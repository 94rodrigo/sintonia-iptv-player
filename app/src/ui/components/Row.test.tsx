/* eslint-disable no-restricted-syntax -- the texts are of the test */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Row } from './Row';

const WIDTH = 1000;
const CARD = 300;

afterEach(() => vi.restoreAllMocks());

/** jsdom has no layout: cards of the same width, side by side. */
function layOut(count: number) {
  const { prototype } = HTMLElement;
  vi.spyOn(prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
  vi.spyOn(prototype, 'scrollWidth', 'get').mockReturnValue(count * CARD);
  vi.spyOn(prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.tagName !== 'BUTTON') return new DOMRect(0, 0, WIDTH, 300);
    const area = this.parentElement as HTMLElement;
    const place = [...area.children].indexOf(this);
    return new DOMRect(place * CARD - area.scrollLeft, 0, CARD, 300);
  });
}

it('takes the pointer to the cards beyond the edge, and the focus with it', () => {
  layOut(10);
  const { container } = render(
    <Row title="x">
      {Array.from({ length: 10 }, (_, index) => (
        <button key={index}>{`card ${index}`}</button>
      ))}
    </Row>,
  );
  const area = container.querySelector('.row__items') as HTMLElement;
  const edges = () => container.querySelector('.row__window')?.className;
  expect(edges()).toBe('row__window row__window--right');
  screen.getByText('card 0').focus();
  const [left, right] = container.querySelectorAll('.row__more');
  fireEvent.click(right as Element);
  fireEvent.scroll(area);
  expect(area.scrollLeft).toBe(800);
  expect(edges()).toContain('row__window--left');
  expect(document.activeElement?.textContent).toBe('card 3');
  fireEvent.click(left as Element);
  expect(area.scrollLeft).toBe(0);
});

it('shows no arrow when everything fits', () => {
  layOut(3);
  const { container } = render(<Row title="x">{null}</Row>);
  expect(container.querySelector('.row__window')?.className).toBe('row__window');
});
