import 'virtual:polyfills';
import '../styles/fonts.css';
import '../styles/tokens.css';
import './page.css';
import { runPage } from './page';
import { Tv } from './tv';

/** Blocked by some settings of privacy, and then even naming it fails. */
function storage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

// The QR code has the PIN after the `#`, which never leaves the browser. It
// does not stay in the address either, where someone could copy it.
const pin = window.location.hash.slice(1);
window.history.replaceState(null, '', '/');
const kept = storage();
void runPage(new Tv(kept ? { storage: kept } : {}), pin);
