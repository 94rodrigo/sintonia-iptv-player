import { describe, expect, it } from 'vitest';
import { cleanTitle } from './title';

describe('cleanTitle', () => {
  it.each([
    ['Duna', 2021, 'Duna', 2021],
    ['Duna (2021)', null, 'Duna', 2021],
    ['Duna (2021) [4K] Dublado', null, 'Duna', 2021],
    ['Duna - 2021', null, 'Duna', 2021],
    ['Duna 2021', 2021, 'Duna', 2021],
    ['Duna [L]', 2021, 'Duna', 2021],
    ['BR | Cidade de Deus FHD', null, 'Cidade de Deus', null],
    ['|EN| The Matrix 1080p x265', 1999, 'The Matrix', 1999],
    ['Blade Runner 2049', 2017, 'Blade Runner 2049', 2017],
    ['1917', 2019, '1917', 2019],
    ['2012', 2012, '2012', 2012],
    ['It: A Coisa', 2017, 'It: A Coisa', 2017],
    ['Es: Um Nome', null, 'Es: Um Nome', null],
    ['Dark S01E02', null, 'Dark', null],
    ['Cinema', null, 'Cinema', null],
    ['(500) Dias com Ela', 2009, '(500) Dias com Ela', 2009],
    ['[LEG] Duna CINEMA', null, 'Duna', null],
    ['SEGURANÇA NACIONAL', null, 'SEGURANÇA NACIONAL', null],
    ['Duna(2021)[4K]', null, 'Duna', 2021],
    ['(2021)', null, '(2021)', 2021],
  ])('%s, %s', (name, year, title, known) => {
    expect(cleanTitle(name, year)).toEqual({ title, year: known });
  });
});
