// Draggable, resizable, snap-to-grid, z-order Window Manager using Pointer Events
(function () {
  const GRID = 24;
  let zCounter = 10;

  function snap(value, enabled) {
    return enabled ? Math.round(value / GRID) * GRID : Math.round(value);
  }

  function nextZ() {
    zCounter += 1;
    return zCounter;
  }

  function bringToFront(el) {
    document.querySelectorAll('.os-window.focused').forEach((w) => w.classList.remove('focused'));
    const z = nextZ();
    el.style.zIndex = String(z);
    el.classList.add('focused');
    return z;
  }

  function computeTiledLayout(count, desktopRect) {
    const startX = desktopRect.width > 820 ? 96 : 14;
    const availW = Math.max(260, desktopRect.width - startX - 16);
    const availH = Math.max(240, desktopRect.height - 28);
    const cols = count <= 1 || availW < 560 ? 1 : 2;
    const rows = Math.ceil(count / cols);
    const gap = 12;
    const winW = Math.max(240, Math.floor((availW - gap * (cols - 1)) / cols));
    const winH = Math.max(210, Math.floor((availH - gap * (rows - 1)) / rows));

    const slots = [];
    for (let i = 0; i < count; i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      slots.push({
        x: startX + col * (winW + gap),
        y: 14 + row * (winH + gap),
        w: winW,
        h: winH,
      });
    }
    return slots;
  }

  function attachWindowInteractions({ el, handleEl, resizeEl, state, getSnap, onChange, onFocus }) {
    el.addEventListener('pointerdown', () => {
      state.z = bringToFront(el);
      if (onFocus) onFocus(state.windowId);
    });

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || state.maximized || window.innerWidth <= 768) return;
      e.preventDefault();
      state.z = bringToFront(el);
      if (onFocus) onFocus(state.windowId);

      const startX = e.clientX;
      const startY = e.clientY;
      const origX = state.x;
      const origY = state.y;
      handleEl.setPointerCapture(e.pointerId);

      const onMove = (ev) => {
        const useSnap = getSnap();
        const desktop = document.getElementById('desktop-surface');
        const maxX = desktop ? Math.max(0, desktop.clientWidth - 120) : 1600;
        const maxY = desktop ? Math.max(0, desktop.clientHeight - 60) : 900;
        const nx = Math.max(0, Math.min(maxX, snap(origX + (ev.clientX - startX), useSnap)));
        const ny = Math.max(0, Math.min(maxY, snap(origY + (ev.clientY - startY), useSnap)));
        state.x = nx;
        state.y = ny;
        el.style.left = `${nx}px`;
        el.style.top = `${ny}px`;
      };

      const onUp = () => {
        handleEl.releasePointerCapture(e.pointerId);
        handleEl.removeEventListener('pointermove', onMove);
        handleEl.removeEventListener('pointerup', onUp);
        if (onChange) onChange();
      };

      handleEl.addEventListener('pointermove', onMove);
      handleEl.addEventListener('pointerup', onUp);
    });

    resizeEl.addEventListener('pointerdown', (e) => {
      if (state.maximized || window.innerWidth <= 768) return;
      e.preventDefault();
      e.stopPropagation();
      state.z = bringToFront(el);

      const startX = e.clientX;
      const startY = e.clientY;
      const origW = state.w;
      const origH = state.h;
      resizeEl.setPointerCapture(e.pointerId);

      const onMove = (ev) => {
        const useSnap = getSnap();
        const nw = Math.max(280, snap(origW + (ev.clientX - startX), useSnap));
        const nh = Math.max(220, snap(origH + (ev.clientY - startY), useSnap));
        state.w = nw;
        state.h = nh;
        el.style.width = `${nw}px`;
        el.style.height = `${nh}px`;
      };

      const onUp = () => {
        resizeEl.releasePointerCapture(e.pointerId);
        resizeEl.removeEventListener('pointermove', onMove);
        resizeEl.removeEventListener('pointerup', onUp);
        if (onChange) onChange();
      };

      resizeEl.addEventListener('pointermove', onMove);
      resizeEl.addEventListener('pointerup', onUp);
    });
  }

  window.FriendBotWM = {
    bringToFront,
    computeTiledLayout,
    attachWindowInteractions,
    nextZ,
  };
})();
