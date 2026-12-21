// Screenshot checks only: the phone screen (?kind=phone) or the Mini window (?kind=mini),
// filled with the state the ride screen sends them (window.trainicScreen in ?sim).
import '../../src/style.css';
import { mountScreen } from '../../src/screen';
import type { ScreenState } from '../../src/remote';

const mini = new URLSearchParams(location.search).get('kind') === 'mini';
if (mini) document.body.className = 'mini';
const root = document.createElement('main');
document.body.append(root);
const update = mountScreen(root, !mini);
(window as { showScreen?: (s: ScreenState) => void }).showScreen = update;
