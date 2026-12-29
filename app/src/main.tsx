import 'virtual:polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { Library } from './data/library';
import { readSetting } from './data/settings';
import { createI18n } from './i18n';
import { detectLanguage, LANGUAGES } from './platform/language';
import { pairingWith } from './platform/pairing';
import { openProxy } from './platform/proxy';
import { Lists } from './state/lists';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/player.css';
import { App } from './ui/App';
import { createImporter } from './workers/createImporter';

/** The same name that `scripts/package-ipk.mjs` gives to the service. */
const SERVICE = 'com.sintonia.tv.service';

const openPairing = pairingWith(SERVICE);

async function start(container: HTMLElement) {
  const chosen = readSetting('language');
  const language = LANGUAGES.find((known) => known === chosen);
  const i18n = await createI18n(language ?? detectLanguage(navigator.language));
  const lists = new Lists(() =>
    Library.open({
      createWorker: createImporter,
      openProxy: (userAgent, onClosed) => openProxy(SERVICE, userAgent, onClosed),
    }),
  );
  createRoot(container).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <App lists={lists} openPairing={openPairing} />
      </I18nextProvider>
    </StrictMode>,
  );
}

const container = document.getElementById('root');
if (container) void start(container);
