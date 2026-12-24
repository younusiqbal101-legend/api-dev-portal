/* Dark loading screen for dark-mode users, before the app loads. A file of its own (not an inline <script>): the
   Content-Security-Policy in nginx.conf allows scripts from the portal itself only. */
try {
  var t = localStorage.getItem('portal.theme');
  if (t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)) document.querySelector('.boot').classList.add('dark');
} catch (e) {}
