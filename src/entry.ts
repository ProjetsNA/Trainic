// The phone screen (?screen=<id>) is a page of its own; everything else is the app.
import './style.css';

const screenId = new URLSearchParams(location.search).get('screen');
if (screenId) {
  // Added to the home screen, the phone screen must reopen on this very link (the app's
  // manifest would send it to the start page instead), so it goes without the manifest.
  document.querySelector('link[rel="manifest"]')?.remove();
  import('./remote').then(({ runPhoneScreen }) => {
    document.body.replaceChildren();
    document.body.classList.add('phone-page');
    const root = document.createElement('main');
    document.body.append(root);
    runPhoneScreen(screenId, root);
  });
} else {
  import('./main');
}
