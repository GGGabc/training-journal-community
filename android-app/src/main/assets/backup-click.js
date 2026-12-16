// System WebView versions vary in whether they report a detached blob-download anchor.
// Handle the journal's own synchronous export button with a top-frame message port.
(function (ticket) {
  const connect = event => {
    if (event.data !== ticket || !event.ports.length) return;
    window.removeEventListener('message', connect);
    const port = event.ports[0];
    document.addEventListener('click', event => {
      if (!event.isTrusted || location.hash !== '#backup' || !event.target.closest('button#export')) return;
      const proto = HTMLAnchorElement.prototype;
      const previous = proto.click;
      function exportAnchor() {
        if (this.download.endsWith('.json') && this.href.startsWith('blob:' + location.origin + '/')) {
          port.postMessage(this.href);
        } else {
          previous.call(this);
        }
      }
      proto.click = exportAnchor;
      setTimeout(() => { if (proto.click === exportAnchor) proto.click = previous; }, 0);
    }, true);
  };
  window.addEventListener('message', connect);
})
