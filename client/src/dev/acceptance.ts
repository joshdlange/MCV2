// Phone preview only. The selector is not authentication: the server verifies
// the existing Firebase token and administrator status on every request.
export function selectPreviewRole() {
  const role = new URLSearchParams(location.search).get('previewAs');
  if (role === 'exit') sessionStorage.removeItem('mcv-preview-role');
  else if (role && ['super','side','photo','review'].includes(role)) sessionStorage.setItem('mcv-preview-role',role);
  const selected = sessionStorage.getItem('mcv-preview-role');
  if (!selected) return;
  const request = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input),location.href);
    if (url.origin!==location.origin || !url.pathname.startsWith('/api/')) return request(input,init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('X-MCV-Preview',selected);
    return request(input,{...init,headers});
  };
}
