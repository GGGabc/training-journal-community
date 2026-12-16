// The native app transfers one message port to the current top-level HTTPS origin.
// This reader only handles the object URL supplied for the user's JSON download.
(function (ticket, url) {
  const receive = async event => {
    if (event.data !== ticket || !event.ports.length) return;
    window.removeEventListener('message', receive);
    const port = event.ports[0];
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      if (blob.type.split(';')[0] !== 'application/json' || !blob.size || blob.size > 16 * 1024 * 1024) throw Error();
      let offset = 0;
      port.onmessage = async message => {
        if (message.data !== 'next') return;
        try {
          if (offset === blob.size) {
            port.postMessage('end');
            port.close();
            return;
          }
          const piece = blob.slice(offset, offset + 24 * 1024);
          offset += piece.size;
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(piece);
          });
          port.postMessage('chunk:' + data.slice(data.indexOf(',') + 1));
        } catch {
          port.postMessage('error');
        }
      };
      port.postMessage('size:' + blob.size);
    } catch {
      port.postMessage('error');
    }
  };
  window.addEventListener('message', receive);
})
