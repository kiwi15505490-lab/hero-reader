(function () {
  'use strict';
  const root = new URL('.', document.currentScript.src);
  const engineURL = new URL('assets/vendor/vosk-0.0.8.js', root);
  const modelURL = new URL('assets/vendor/vosk-model-small-en-us-0.15.tar.gz', root);
  const maxSeconds = 180;
  const noModel = '本机英文模型加载失败；可回听录音，不评分。请检查离线资源或联网重试。';
  const noPCM = '未能完整采集识别用音频；可回听录音，不评分。';
  const cancelledResult = () => ({ blob: null, text: '', error: '录音已取消。' });
  let engineLoad, preparing, model, abortLoad, current, generation = 0;

  function loadEngine() {
    if (window.Vosk) return Promise.resolve();
    if (!engineLoad) engineLoad = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const finish = ok => {
        clearTimeout(timer); script.onload = script.onerror = null; script.remove();
        if (ok) resolve(); else reject(new Error('无法读取本地识别引擎'));
      };
      const timer = setTimeout(() => finish(false), 30000);
      script.src = engineURL.href;
      script.onload = () => finish(!!window.Vosk);
      script.onerror = () => finish(false);
      document.head.append(script);
    }).catch(error => { engineLoad = null; throw error; });
    return engineLoad;
  }

  function loadModel() {
    const instance = new window.Vosk.Model(modelURL.href, -2);
    return new Promise((resolve, reject) => {
      // 0.0.8 的 terminate() 需要已加载的模型；未就绪或崩溃时直接结束 Worker。
      const fail = () => {
        cleanup(); instance.worker.terminate(); reject(new Error('离线模型加载失败或中断'));
      };
      const loaded = event => {
        if (!event.detail.result) return fail();
        cleanup();
        const invalidate = () => {
          if (model === instance) model = null;
          instance.worker.terminate();
        };
        instance.worker.addEventListener('error', invalidate, { once: true });
        instance.worker.addEventListener('messageerror', invalidate, { once: true });
        resolve(instance);
      };
      const timer = setTimeout(fail, 180000);
      const cleanup = () => {
        abortLoad = null; clearTimeout(timer);
        instance.removeEventListener('load', loaded);
        instance.removeEventListener('error', fail);
        instance.worker.removeEventListener('error', fail);
        instance.worker.removeEventListener('messageerror', fail);
      };
      abortLoad = fail;
      instance.addEventListener('load', loaded);
      instance.addEventListener('error', fail);
      instance.worker.addEventListener('error', fail);
      instance.worker.addEventListener('messageerror', fail);
    });
  }

  async function prepare(onStatus) {
    if (!model?.ready) {
      onStatus?.('正在准备本机英文识别；首次需加载离线模型。');
      const version = generation;
      if (!preparing) preparing = (async () => {
        await loadEngine();
        if (version !== generation) throw new Error('已离开页面');
        model = await loadModel();
      })().finally(() => { preparing = null; });
      try { await preparing; }
      catch (cause) { onStatus?.(noModel); throw new Error(noModel, { cause }); }
    }
    onStatus?.('本机英文识别已就绪。');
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

  async function start({ onStatus, onInterrupted } = {}) {
    if (current) throw new Error('已有录音正在进行或识别中，请先停止或取消。');
    if (document.hidden || (navigator.userActivation && !navigator.userActivation.isActive)) {
      throw new Error('请在页面打开时亲自点录音按钮。');
    }
    if (window.isSecureContext === false || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw new Error('此环境不支持录音，请使用 HTTPS 页面中的 Safari。');
    }

    let stream, recorder, context, source, tap, recognizer, sessionModel;
    let maxTimer, recorderDone, modelDone, finishASR, stopPromise, cancelWait;
    let recording = false, cancelled = false, asrError = '', recordingError = '';
    let rate, samples = 0, audibleSamples = 0;
    const pcm = [], chunks = [], words = [];
    const cancellation = new Promise(resolve => { cancelWait = resolve; });
    const session = { stop, cancel };
    const active = { cancel, onHidden: () => {
      if (recording) interrupt('页面进入后台，已停止录音。');
      else if (!stopPromise) cancel();
    } };
    current = active;

    function releaseCapture() {
      recording = false; clearTimeout(maxTimer);
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { recordingError = '录音未能正常结束，请重试。'; }
      }
      for (const track of stream?.getTracks() || []) {
        track.removeEventListener('ended', deviceEnded); track.stop();
      }
      stream = null;
      if (tap) tap.onaudioprocess = null;
      source?.disconnect(); tap?.disconnect(); source = tap = null;
      if (context) {
        context.onstatechange = null;
        if (context.state !== 'closed') context.close().catch(() => {});
        context = null;
      }
    }
    function cleanup() {
      if (recorder) recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      recorder = null;
      finishASR?.();
      pcm.length = chunks.length = words.length = 0;
      if (current === active) current = null;
    }
    function cancel() {
      if (cancelled) return;
      cancelled = true; cancelWait(); releaseCapture(); cleanup();
    }
    function interrupt(reason) {
      if (!recording) return;
      stop(); // 先关麦；界面再调用 stop() 会取回同一个 Promise。
      onInterrupted?.(reason);
    }
    function deviceEnded() {
      if (!recording) return;
      recordingError = '录音设备已中断，不评分。请检查麦克风后重试。';
      interrupt(recordingError);
    }
    function capture(event) {
      if (!recording || asrError) return;
      const input = event.inputBuffer.getChannelData(0);
      const n = Math.min(input.length, rate * maxSeconds - samples);
      if (n > 0) {
        // Web Audio 会复用输入缓冲区；复制后即使冷启动跨过 stop() 也能从第一块开始识别。
        const block = input.slice(0, n);
        pcm.push(block); samples += n;
        let energy = 0;
        for (let i = 0; i < n; i++) energy += block[i] * block[i];
        if (energy > n * 0.003 * 0.003) audibleSamples += n;
      }
      if (samples >= rate * maxSeconds) interrupt('已达到 180 秒，录音已停止。');
    }

    function recognize() {
      return new Promise(resolve => {
        let timer, next = 0, flushing = false;
        function finish() {
          clearTimeout(timer);
          sessionModel.worker.removeEventListener('error', failed);
          sessionModel.worker.removeEventListener('messageerror', failed);
          try { recognizer?.remove(); } catch { /* Worker 可能已退出。 */ }
          recognizer = finishASR = null;
          pcm.length = 0; resolve();
        }
        function failed() { asrError = '本机识别中断，可回听录音，不评分。'; finish(); }
        function feed() {
          try {
            clearTimeout(timer); timer = setTimeout(failed, 20000);
            if (next === pcm.length) { flushing = true; recognizer.retrieveFinalResult(); return; }
            // 每次只发送约半秒，等本块的 result/partialresult 再继续，避免慢设备堆满 Worker。
            const begin = next;
            let length = 0;
            while (next < pcm.length && length < rate / 2) length += pcm[next++].length;
            const data = new Float32Array(length);
            let offset = 0;
            for (let i = begin; i < next; i++) { data.set(pcm[i], offset); offset += pcm[i].length; pcm[i] = null; }
            recognizer.acceptWaveformFloat(data, rate);
          } catch { failed(); }
        }
        function received(message) {
          if (!finishASR) return;
          if (message.event === 'result' && message.result?.text?.trim()) words.push(message.result.text.trim());
          if (!flushing) feed(); else if (message.event === 'result') finish();
        }
        finishASR = finish;
        try {
          sessionModel.worker.addEventListener('error', failed);
          sessionModel.worker.addEventListener('messageerror', failed);
          recognizer = new sessionModel.KaldiRecognizer(rate);
          recognizer.on('result', received); recognizer.on('partialresult', received); recognizer.on('error', failed);
          feed();
        } catch { failed(); }
      });
    }

    function stop() {
      if (stopPromise) return stopPromise;
      if (cancelled) return Promise.resolve(cancelledResult());
      releaseCapture(); // 同步停轨，下面等待封装、模型或识别都不占用麦克风。
      stopPromise = (async () => {
        try {
          let timer;
          await Promise.race([cancellation, recorderDone, new Promise(resolve => {
            timer = setTimeout(() => { recordingError = '录音封装超时，请重新录音。'; resolve(); }, 5000);
          })]).finally(() => clearTimeout(timer));
          if (cancelled) return cancelledResult();
          const blob = chunks.length ? new Blob(chunks, { type: chunks[0].type || recorder.mimeType }) : null;
          if (!blob) recordingError ||= '没有可回听的录音，请重试。';
          if (!asrError && !samples) asrError = '没有采集到声音，请稍等录音开始后再说话。';
          if (!asrError && audibleSamples < rate * 0.08) asrError = '没有检测到足够的声音，不评分。请靠近麦克风重试。';
          if (!recordingError && !asrError) {
            onStatus?.(model?.ready ? '正在本机识别录音。' : '麦克风已关闭，正在等待本机英文模型。');
            await Promise.race([modelDone, cancellation]);
            if (cancelled) return cancelledResult();
            sessionModel = model;
            if (!sessionModel?.ready) asrError ||= noModel;
            if (!asrError) await recognize();
          }
          if (cancelled) return cancelledResult();
          const text = recordingError || asrError ? '' : words.join(' ').trim();
          const error = recordingError || asrError || (!text && '没有识别到英文，可回听后重试。');
          return { blob, text, ...(error ? { error } : {}) };
        } finally { cleanup(); }
      })();
      return stopPromise;
    }

    try {
      onStatus?.('正在申请麦克风权限…');
      const access = navigator.mediaDevices.getUserMedia({ video: false, audio: { channelCount: { ideal: 1 } } }).then(value => {
        // 浏览器的权限弹窗不可撤销；离页后才授权也必须关掉返回的所有轨道。
        if (cancelled) { for (const track of value.getTracks()) track.stop(); }
        else stream = value;
      });
      // 仍在同一用户手势内，先解锁 iOS Web Audio；权限被拒或取消都会关闭上下文。
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        context = new AC(); context.resume().catch(() => {});
      } catch { asrError = noPCM; }
      await Promise.race([access, cancellation]);
      if (cancelled) throw new Error('录音已取消。');
      recorder = makeRecorder(stream);
      if (!asrError) {
        try {
          rate = context.sampleRate;
          source = context.createMediaStreamSource(stream);
          tap = context.createScriptProcessor(1024, 1, 1);
          tap.onaudioprocess = capture; source.connect(tap); tap.connect(context.destination);
          // 已获采集权限后 WebKit 可再次尝试恢复；不在红色录音状态中悄悄遗漏开头。
          if (context.state !== 'running') {
            let timer;
            await Promise.race([context.resume(), cancellation, new Promise(resolve => {
              timer = setTimeout(resolve, 500);
            })]).finally(() => clearTimeout(timer));
            if (context?.state !== 'running') asrError = noPCM;
          }
        } catch { asrError = noPCM; }
      }
      if (cancelled) throw new Error('录音已取消。');
      if (!stream.getAudioTracks().some(track => track.readyState === 'live')) throw new Error('麦克风已断开，请重新录音。');
      recorder.ondataavailable = event => { if (!cancelled && event.data?.size) chunks.push(event.data); };
      recorderDone = new Promise(resolve => { recorder.onstop = () => { resolve(); deviceEnded(); }; });
      recorder.onerror = deviceEnded;
      for (const track of stream.getTracks()) track.addEventListener('ended', deviceEnded);
      if (context && !asrError) context.onstatechange = () => {
        if (recording && context.state !== 'running') { asrError = noPCM; interrupt('音频采集被系统中断，已停止录音。'); }
      };
      recorder.start(); recording = true;
      maxTimer = setTimeout(() => interrupt('已达到 180 秒，录音已停止。'), maxSeconds * 1000);
      if (!asrError) modelDone = prepare().catch(() => { if (!cancelled) asrError = noModel; });
      onStatus?.(asrError || '正在录音；音频仅在本机处理。');
      return session;
    } catch (error) {
      cancel();
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') throw new Error('未获得麦克风权限，请在浏览器网站设置中允许后重试。', { cause: error });
      if (error.name === 'NotFoundError' || error.name === 'NotReadableError') throw new Error('无法使用麦克风，请检查设备连接或关闭占用麦克风的应用。', { cause: error });
      throw error;
    }
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) current?.onHidden(); });
  window.addEventListener('pagehide', () => {
    ++generation; current?.cancel(); abortLoad?.(); model?.terminate(); model = null;
  });
  window.HeroVoice = Object.freeze({ prepare, start });
})();
