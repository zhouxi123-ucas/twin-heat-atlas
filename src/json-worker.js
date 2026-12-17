self.onmessage = async (event) => {
  const { id, url } = event.data || {};
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const value = JSON.parse(await response.text());
    self.postMessage({ id, ok: true, value });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || 'JSON Worker 解析失败' });
  }
};
