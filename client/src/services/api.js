const apiBase = (import.meta.env?.VITE_API_URL ?? '').replace(/\/$/, '');

async function request(path, options = {}) {
  const response = await fetch(`${apiBase}/api${path}`, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers
    }
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') {
      window.dispatchEvent(new Event('twotalk:unauthorized'));
    }
    const error = new Error(data.error ?? 'Something went wrong. Please try again.');
    error.status = response.status;
    error.details = data.details;
    throw error;
  }
  return data;
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
  patch: (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: (path, body = {}) => request(path, { method: 'DELETE', body: JSON.stringify(body) }),
  upload(path, file, onProgress) {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('POST', `${apiBase}/api${path}`);
      request.withCredentials = true;
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
      };
      request.onload = () => {
        let data;
        try { data = JSON.parse(request.responseText); } catch { data = {}; }
        if (request.status >= 200 && request.status < 300) resolve(data);
        else {
          if (request.status === 401) window.dispatchEvent(new Event('twotalk:unauthorized'));
          reject(Object.assign(new Error(data.error ?? 'Image upload failed.'), { status: request.status }));
        }
      };
      request.onerror = () => reject(new Error('Network error while uploading the image.'));
      const formData = new FormData();
      formData.append('image', file);
      request.send(formData);
    });
  }
};

export function socketUrl() {
  return import.meta.env.VITE_SOCKET_URL || undefined;
}
