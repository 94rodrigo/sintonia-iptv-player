/* global nacl */
(function () {
  'use strict';

  var MESSAGES = {
    pin: 'Código incorreto. Confira o código na TV: ele pode ter mudado.',
    wait: 'Muitas tentativas. Aguarde alguns segundos e tente de novo.',
    closed: 'A conexão foi encerrada. Abra o teste de novo na TV e recarregue esta página.',
  };
  var FAILURE = 'Não foi possível falar com a TV. Confira se o teste está aberto nela.';

  var form = document.getElementById('form');
  var status = document.getElementById('status');
  var button = form.querySelector('button');

  function encode(bytes) {
    return btoa(String.fromCharCode.apply(null, bytes));
  }

  function decode(text) {
    return Uint8Array.from(atob(text), function (char) {
      return char.charCodeAt(0);
    });
  }

  function send(session) {
    var keys = nacl.box.keyPair();
    var nonce = nacl.randomBytes(nacl.box.nonceLength);
    var content = JSON.stringify({ pin: form.pin.value.trim(), data: { text: form.text.value } });
    var box = nacl.box(
      new TextEncoder().encode(content),
      nonce,
      decode(session.publicKey),
      keys.secretKey,
    );
    return fetch('/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: session.id,
        publicKey: encode(keys.publicKey),
        nonce: encode(nonce),
        box: encode(box),
      }),
    });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    button.disabled = true;
    // Closes the keyboard, which would cover the answer.
    if (document.activeElement) document.activeElement.blur();
    status.textContent = 'Enviando...';
    fetch('/session')
      .then(function (response) {
        return response.json();
      })
      .then(send)
      .then(function (response) {
        return response.json();
      })
      .then(
        function (answer) {
          // Sent only once: the TV closes the connection right after.
          if (answer.ok) form.hidden = true;
          status.textContent = answer.ok
            ? 'Enviado. Pode fechar esta página e olhar a TV.'
            : MESSAGES[answer.error] || FAILURE;
        },
        function () {
          status.textContent = FAILURE;
        },
      )
      .then(function () {
        button.disabled = false;
      });
  });
})();
