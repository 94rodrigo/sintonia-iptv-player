import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { createMockServer, REQUIRED_USER_AGENT } from '../mock/server.mjs';
import { makeMedia, mediaDir } from './make-media.mjs';
import { lanAddress, PORT, readToken } from './poc-settings.mjs';

// A provider with made-up channels for the TV, on the local network.
const address = lanAddress();
console.log('Gerando os vídeos de teste (só na primeira vez)...');
await makeMedia();
const mock = createMockServer({ mediaDir, token: readToken() });
let isDown = false;
const server = createServer((request, response) => {
  if (isDown) request.socket.destroy();
  else mock.emit('request', request, response);
});
server.on('error', ({ code, message }) => {
  console.error(
    code === 'EADDRINUSE'
      ? `A porta ${PORT} já está em uso. Encerre o outro servidor de testes com Ctrl+C.`
      : message,
  );
  process.exit(1);
});
server.listen(PORT, address, () => {
  const base = `http://${address}:${PORT}`;
  console.log(`
Lista Xtream de teste:
  Servidor: ${base}/panel/300-20-10
  Usuário:  demo
  Senha:    demo

A mesma lista, para um servidor que exige User-Agent:
  Servidor:   ${base}/ua/panel/300-20-10
  User-Agent: ${REQUIRED_USER_AGENT}

Enter derruba o servidor, e outro Enter o religa. Ctrl+C encerra.`);
});
createInterface({ input: process.stdin }).on('line', () => {
  isDown = !isDown;
  if (isDown) server.closeAllConnections();
  const time = new Date().toLocaleTimeString('pt-BR');
  console.log(`${time} ${isDown ? 'Servidor FORA DO AR' : 'Servidor no ar'}`);
});
