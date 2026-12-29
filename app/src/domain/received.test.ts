import { describe, expect, it } from 'vitest';
import { problemsOf } from './address';
import { emptyProfile, type Profile } from './profile';
import { profileOf, readReceived, type ReceivedList } from './received';

const xtream: ReceivedList = {
  type: 'xtream',
  name: ' Sala ',
  address: 'tv.example.com:8080/',
  username: ' ana ',
  password: ' a b ',
  output: 'ts',
  guide: ' https://tv.example.com/guide.xml ',
  userAgent: ' Test/1 ',
};
const file: ReceivedList = {
  ...xtream,
  type: 'file',
  name: 'Arquivo',
  address: '',
  username: '',
  password: '',
  size: 10,
};

describe('readReceived', () => {
  it('takes only the known fields', () => {
    expect(readReceived({ ...xtream, id: 'x', refresh: 'opening' })).toEqual(xtream);
    expect(readReceived(file)).toEqual(file);
    expect(readReceived({ ...xtream, output: 'other' })?.output).toBe('hls');
  });

  it.each([
    null,
    'text',
    {},
    { ...xtream, type: 'other' },
    { ...xtream, name: 1 },
    { ...file, size: undefined },
  ])('refuses %j', (value) => expect(readReceived(value)).toBeNull());
});

describe('profileOf', () => {
  it('cleans the list as the form of the TV does', () => {
    expect(profileOf(xtream, [], 'new')).toEqual({
      id: 'new',
      type: 'xtream',
      name: 'Sala',
      address: 'http://tv.example.com:8080',
      username: 'ana',
      // A password may begin or end with a space.
      password: ' a b ',
      output: 'ts',
      guide: 'https://tv.example.com/guide.xml',
      userAgent: 'Test/1',
      refresh: 'daily',
    });
  });

  it('drops the account of a list that has none', () => {
    const { username, password } = profileOf({ ...xtream, type: 'm3u' }, [], 'new');
    expect([username, password]).toEqual(['', '']);
  });

  it('takes the place of the same list, with the choices made on the TV', () => {
    const saved: Profile = {
      ...profileOf(xtream, [], 'old'),
      name: 'Antiga',
      password: 'antiga',
      refresh: 'manual',
    };
    const again = profileOf(xtream, [{ ...emptyProfile, id: 'other' }, saved], 'new');
    expect(again).toMatchObject({ id: 'old', name: 'Sala', password: ' a b ', refresh: 'manual' });
    expect(profileOf({ ...xtream, username: 'bia' }, [saved], 'new').id).toBe('new');
    // What the page left empty is not a change, because it cannot show it.
    const complete = { ...saved, guide: 'https://a.example/guide', userAgent: 'Player/1' };
    const { guide, userAgent } = profileOf(
      { ...xtream, guide: '', userAgent: 'Player/2' },
      [complete],
      'new',
    );
    expect([guide, userAgent]).toEqual(['https://a.example/guide', 'Player/2']);
  });

  it('gives another name to a different list with the same one', () => {
    const saved = ['Sala', 'sala 2'].map((name) => ({ ...emptyProfile, id: name, name }));
    expect(profileOf(xtream, saved, 'new').name).toBe('Sala 3');
    const long = 'x'.repeat(40);
    const { name } = profileOf({ ...xtream, name: long }, [{ ...emptyProfile, name: long }], 'new');
    expect(name).toBe(`${'x'.repeat(38)} 2`);
  });

  it('tells files apart by the name, which is all they have', () => {
    const saved = profileOf(file, [], 'old');
    expect(saved).toMatchObject({ address: '', refresh: 'manual' });
    expect(problemsOf(saved)).toEqual({});
    expect(profileOf({ ...file, name: 'ARQUIVO ' }, [saved], 'new').id).toBe('old');
    expect(profileOf({ ...file, name: 'Outro' }, [saved], 'new').id).toBe('new');
    // A link with the same name is another list.
    expect(profileOf({ ...xtream, type: 'm3u', name: 'Arquivo' }, [saved], 'new').id).toBe('new');
  });
});
