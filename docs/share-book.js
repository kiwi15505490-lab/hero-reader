(() => {
  'use strict';
  const link = new URL('./', location.href);
  if (link.protocol !== 'https:' || !/^[a-z0-9-]+\.github\.io$/i.test(link.hostname)) return;
  const section = document.getElementById('shareBook');
  if (!section || typeof qrcode !== 'function') return;
  const matrix = qrcode(0, 'M');
  matrix.addData(link.href, 'Byte'); matrix.make();
  const n = matrix.getModuleCount(), pad = 4, px = 8;
  const canvas = document.getElementById('bookQR');
  canvas.width = canvas.height = (n + pad * 2) * px;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (matrix.isDark(r, c)) ctx.fillRect((c + pad) * px, (r + pad) * px, px, px);
  }
  const entry = document.getElementById('bookLink'); entry.href = link.href; entry.textContent = link.href;
  const save = document.getElementById('saveBookQR'); save.href = canvas.toDataURL('image/png');
  section.hidden = false;
})();
