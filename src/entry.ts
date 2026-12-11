// The phone screen (?screen=<id>) is a page of its own; everything else is the app.
import './style.css';

const screenId = new URLSearchParams(location.search).get('screen');
if (screenId) {
  import('./remote').then(({ runPhoneScreen }) => {
    document.body.replaceChildren();
    const root = document.createElement('main');
    document.body.append(root);
    runPhoneScreen(screenId, root);
  });
} else {
  import('./main');
}
