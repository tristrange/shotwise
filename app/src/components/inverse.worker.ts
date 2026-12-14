import { runInverseStudy } from '../domain/inverseModel';

self.onmessage = ({
  data,
}: MessageEvent<Parameters<typeof runInverseStudy>>) => {
  try {
    self.postMessage({ result: runInverseStudy(...data) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
