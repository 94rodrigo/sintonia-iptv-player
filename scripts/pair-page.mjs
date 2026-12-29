import { poll } from './browser.mjs';

/** The page of the phone or computer, used as a person would. */
export async function openPairPage(browser, address) {
  const phone = await browser.newPage();
  await phone.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await phone.send('Page.navigate', { url: address });
  const view = () =>
    phone.evaluate(
      `(() => {
        const shown = document.querySelector('[data-view]:not([hidden])');
        return shown ? shown.dataset.view + ': ' + shown.innerText : '';
      })()`,
    );
  /** Waits for a part of the page, and for a text in it. */
  const waitFor = async (name, text = '') => {
    const accept = (value) => value.startsWith(`${name}:`) && value.includes(text);
    const last = await poll(async () => (await view()) ?? '', accept, 100);
    if (!accept(last)) throw new Error(`página: esperava "${name}: ${text}", veio "${last}"`);
  };
  /** Types in the fields, by their ids, and sends the form that is shown. */
  const submit = (fields = {}) =>
    phone.evaluate(`(() => {
      for (const [id, value] of Object.entries(${JSON.stringify(fields)})) {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.querySelector('form:not([hidden]) [type="submit"]').click();
    })()`);
  const chooseType = (type) =>
    phone.evaluate(`document.querySelector('[value="${type}"]').click()`);
  const chooseFile = async (file) => {
    const { root } = await phone.send('DOM.getDocument');
    const { nodeId } = await phone.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '#file',
    });
    await phone.send('DOM.setFileInputFiles', { files: [file], nodeId });
  };
  const isWide = () => phone.evaluate('document.documentElement.scrollWidth > innerWidth');
  return { phone, waitFor, submit, chooseType, chooseFile, isWide };
}
