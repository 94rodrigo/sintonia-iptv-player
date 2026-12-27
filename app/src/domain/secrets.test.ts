import { expect, it } from 'vitest';
import { maskSecrets, serverOf } from './secrets';

const SECRET = 'HiddenValue';

it.each([
  `failed http://tv.example.com:8080/live/${SECRET}/${SECRET}/1.ts now`,
  `http://${SECRET}:${SECRET}@tv.example.com/list`,
  `https://tv.example.com/get.php?username=${SECRET}&password=${SECRET}`,
  `/player_api.php?username=${SECRET}&password=${SECRET}&action=x`,
  `http://127.0.0.1:4000/abc/data/http%3A%2F%2Ftv.example.com%2Flive%2F${SECRET}%2F1.ts`,
  `sent http%3A%2F%2Ftv.example.com%2F${SECRET} to the proxy`,
  `rtmp://tv.example.com/${SECRET}`,
])('leaves no secret in %j', (text) => {
  expect(maskSecrets(text)).not.toContain(SECRET);
});

it.each(["pa'ss9", 'a b"c!', 'x<y&z', 'p%40'])(
  'hides the password %j inside an address',
  (password) => {
    const query = new URLSearchParams({ x: password }).toString().slice(2);
    for (const form of [password, encodeURIComponent(password), query]) {
      const masked = maskSecrets(`http://tv.example.com/live/ana/${form}/1.ts and ${form}`, [
        password,
      ]);
      expect(masked).not.toContain(form);
      expect(masked).not.toContain(form.slice(-3));
    }
  },
);

it('accepts text that is not valid Unicode', () => {
  expect(maskSecrets('a \ud800xyz b', ['\ud800xyz'])).toBe('a … b');
});

it('keeps the server, which helps to find the problem', () => {
  expect(maskSecrets('GET http://tv.example.com:8080/a/b?c=d failed')).toBe(
    'GET http://tv.example.com:8080/… failed',
  );
  expect(serverOf(' http://a:b@tv.example.com:8080/x ')).toBe('http://tv.example.com:8080');
  expect(serverOf('nothing')).toBe('');
});

it('hides the values of the profile anywhere, also encoded', () => {
  expect(maskSecrets('user ana maria, p%40ss or p@ss', ['ana maria', 'p@ss', 'x'])).toBe(
    'user …, … or …',
  );
});
