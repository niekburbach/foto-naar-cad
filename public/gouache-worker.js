// Rekent het gouachefilter buiten de hoofdthread, zodat de pagina soepel blijft bij het schuiven.
import { gouache } from './gouache-filter.js';

self.onmessage = (e) => {
  const { id, img, opts } = e.data;
  try {
    const r = gouache(img, opts);
    self.postMessage({ id, img: { width: r.width, height: r.height, data: r.data }, palette: r.palette }, [r.data.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
