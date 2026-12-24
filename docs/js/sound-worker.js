/* DASZFRAME — runs js/sound.js in the background. */
importScripts('sound.js');
self.onmessage = ({ data }) => {
  try {
    const out = self.DZSound.treat(data.channels, data.recipe, u => self.postMessage({ progress: u })), file = self.DZSound.wav(out);
    self.postMessage({ file }, [file]);
  } catch (err) { self.postMessage({ error: String((err && err.message) || err) }); }
};
