(function () {
  'use strict';
  const root = new URL('.', document.currentScript.src);
  const engineURL = new URL('assets/vendor/vosk-0.0.8.js', root);
  const modelURL = new URL('assets/vendor/vosk-model-small-en-us-0.15.tar.gz', root);
  const noModel = '离线识别未准备好；本次只录音，可回听，不评分。';
  let engineLoad, preparing, model, abortLoad, current, generation = 0;

  function loadEngine() {
    if (window.Vosk) return Promise.resolve();
    if (!engineLoad) engineLoad = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = engineURL.href;
      script.onload = () => window.Vosk ? resolve() : reject(new Error('本地识别引擎无效'));
      script.onerror = () => { script.remove(); reject(new Error('无法读取本地识别引擎')); };
      document.head.append(script);
    }).catch(error => { engineLoad = null; throw error; });
    return engineLoad;
  }

  function loadModel() {
    const instance = new window.Vosk.Model(modelURL.href, -2);
    return new Promise((resolve, reject) => {
      // 固定版本 0.0.8 的公开 terminate() 依赖模型已成功加载；加载失败时直接释放 Worker。
      const fail = () => {
        cleanup(); instance.worker.terminate(); reject(new Error('离线模型加载失败或中断'));
      };
      const loaded = event => {
        if (!event.detail.result) return fail();
        cleanup(); resolve(instance);
      };
      const timer = setTimeout(fail, 180000);
      const cleanup = () => {
        abortLoad = null; clearTimeout(timer);
        instance.removeEventListener('load', loaded);
        instance.removeEventListener('error', fail);
        instance.worker.removeEventListener('error', fail);
      };
      abortLoad = fail;
      instance.addEventListener('load', loaded);
      instance.addEventListener('error', fail);
      instance.worker.addEventListener('error', fail);
    });
  }

  async function prepare(onStatus) {
    if (!model?.ready) {
      onStatus?.('正在准备本机英文识别（首次约 45 MB）；不会打开麦克风。');
      const version = generation;
      if (!preparing) preparing = (async () => {
        await loadEngine();
        if (version !== generation) throw new Error('已离开页面');
        model = await loadModel();
      })().finally(() => { preparing = null; });
      try { await preparing; }
      catch (cause) {
        const message = '离线识别不可用。可直接录音回听，或联网重新准备本地模型。';
        onStatus?.(message); throw new Error(message, { cause });
      }
    }
    onStatus?.('本机英文识别已就绪；点录音才会打开麦克风。');
  }

  function makeRecorder(stream) {
    const R = window.MediaRecorder;
    for (const type of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm']) {
      if (R.isTypeSupported?.(type)) {
        try { return new R(stream, { mimeType: type }); } catch { /* 再试下一种编码。 */ }
      }
    }
    return new R(stream);
  }

  async function start({ onStatus } = {}) {
    if (current) throw new Error('已有录音正在进行，请先停止。');
    if (document.hidden || (navigator.userActivation && !navigator.userActivation.isActive)) {
      throw new Error('请在页面打开时亲自点录音按钮。');
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw new Error('此环境不支持录音，请使用 HTTPS 页面中的 Safari。');
    }

    let stream, recorder, context, source, tap, recognizer, finishRecognition, recorderDone, audioClosed;
    let stopped, cancelled = false, inFlight = 0, asrError = '', recordingError = '';
    let finalizing = false, sessionModel = model?.ready ? model : null;
    const chunks = [], words = [];
    const session = { stop, cancel };
    const active = { cancel, onHidden: () => recorderDone ? stop() : cancel() };
    current = active;
    const clearCurrent = () => { if (current === active) current = null; };
    const asrFail = () => {
      asrError = '本机识别中断，可回听录音，不评分。';
      finishRecognition?.();
    };
    function disconnectAudio() {
      if (tap) tap.onaudioprocess = null;
      source?.disconnect(); tap?.disconnect();
      source = tap = null;
      if (context) {
        const ac = context;
        context = null;
        audioClosed = ac.close().catch(() => {});
      }
    }
    function removeRecognizer() {
      if (recognizer) recognizer.remove();
      recognizer = null;
      sessionModel?.worker.removeEventListener('error', asrFail);
      sessionModel = null;
    }
    function releaseTracks() {
      for (const track of stream?.getTracks() || []) {
        track.removeEventListener('ended', interrupted); track.stop();
      }
    }
    function interrupted() {
      recordingError = '录音设备已中断，请检查麦克风后重试。';
      if (!finalizing) stop();
    }
    function cancel() {
      cancelled = true;
      finishRecognition?.();
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      disconnectAudio(); releaseTracks(); removeRecognizer();
      chunks.length = words.length = 0;
      clearCurrent();
    }
    function stop() {
      if (stopped) return stopped;
      if (cancelled) return Promise.resolve({ blob: null, text: '', error: '录音已取消。' });
      finalizing = true;
      stopped = (async () => {
        if (recorder && recorder.state !== 'inactive') recorder.stop();
        disconnectAudio(); releaseTracks();
        try {
          const recognition = recognizer && !asrError ? new Promise(resolve => {
            const timer = setTimeout(asrFail, 12000);
            finishRecognition = () => { clearTimeout(timer); resolve(); };
            // 每个音频块有且仅有一个 result/partialresult；最后一个 result 才是冲刷完成。
            try { recognizer.retrieveFinalResult(); } catch { asrFail(); }
          }) : Promise.resolve();
          let timer;
          await Promise.all([recognition, Promise.race([recorderDone, new Promise(resolve => {
            timer = setTimeout(() => { recordingError = '录音封装超时，请重新录音。'; resolve(); }, 5000);
          })]).finally(() => clearTimeout(timer))]);
          const type = chunks[0]?.type || recorder?.mimeType || '';
          const blob = !cancelled && chunks.length ? new Blob(chunks, { type }) : null;
          const text = !cancelled && !recordingError && !asrError ? words.join(' ').trim() : '';
          const error = cancelled ? '录音已取消。' : recordingError || (!blob && '没有可回听的录音。') || asrError || (!text && '没有识别到英文，可回听后重试。');
          return { blob, text, ...(error ? { error } : {}) };
        } finally {
          removeRecognizer(); chunks.length = words.length = 0; finishRecognition = null;
          clearCurrent();
        }
      })();
      return stopped;
    }

    try {
      // 直接在按钮手势中申请。等采集成功才创建音频上下文，拒绝权限不遗留 Web Audio。
      stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: { channelCount: { ideal: 1 } } }).catch(error => {
        if (error.name === 'NotAllowedError') throw new Error('未获得麦克风权限，请在 Safari 网站设置中允许后重试。', { cause: error });
        throw error;
      });
      if (cancelled) { releaseTracks(); throw new Error('录音已取消。'); }
      recorder = makeRecorder(stream);
      if (sessionModel) {
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          context = new AC();
          // 已在采集，可在 WebKit 恢复 Web Audio；若仍受系统限制，仅录音而不阻塞。
          let timer;
          const running = await Promise.race([context.resume().then(() => true, () => false), new Promise(resolve => {
            timer = setTimeout(() => resolve(false), 1500);
          })]).finally(() => clearTimeout(timer));
          if (!running || context?.state !== 'running') throw new Error('音频处理不可用');
          recognizer = new sessionModel.KaldiRecognizer(context.sampleRate);
          sessionModel.worker.addEventListener('error', asrFail);
          const received = message => {
            if (cancelled) return;
            if (message.event === 'result' && message.result.text?.trim()) words.push(message.result.text.trim());
            if (inFlight > 0) --inFlight;
            else if (finalizing && message.event === 'result') finishRecognition?.();
          };
          recognizer.on('result', received); recognizer.on('partialresult', received); recognizer.on('error', asrFail);
          source = context.createMediaStreamSource(stream);
          // Safari 和 standalone 均可使用；单输入单输出，输出缓冲保持静音以免回授。
          tap = context.createScriptProcessor(2048, 1, 1);
          tap.onaudioprocess = event => {
            if (finalizing || cancelled || asrError) return;
            try { recognizer.acceptWaveform(event.inputBuffer); ++inFlight; } catch { asrFail(); }
          };
          source.connect(tap); tap.connect(context.destination);
        } catch { asrFail(); disconnectAudio(); removeRecognizer(); }
      } else { asrError = noModel; disconnectAudio(); }
      if (cancelled) throw new Error('录音已取消。');
      recorder.ondataavailable = event => { if (!cancelled && event.data?.size) chunks.push(event.data); };
      recorderDone = new Promise(resolve => {
        recorder.onstop = () => { resolve(); if (!finalizing && !cancelled) interrupted(); };
      });
      recorder.onerror = interrupted;
      for (const track of stream.getTracks()) track.addEventListener('ended', interrupted);
      recorder.start();
      onStatus?.(asrError || '正在录音并在本机识别；音频不会上传。');
      return session;
    } catch (error) {
      cancel();
      if (audioClosed) await audioClosed;
      throw error;
    }
  }

  // 切到后台即释放麦克风；已开始的录音可由界面取回，权限请求仍在途则取消。
  document.addEventListener('visibilitychange', () => { if (document.hidden) current?.onHidden(); });
  window.addEventListener('pagehide', () => {
    ++generation; current?.cancel(); abortLoad?.(); model?.terminate(); model = null;
  });
  window.HeroVoice = Object.freeze({ prepare, start });
})();
