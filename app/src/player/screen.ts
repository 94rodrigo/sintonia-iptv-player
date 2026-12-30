import type { Channel } from '../domain/catalog';
import { Player } from './player';

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

/**
 * The only media element of the app, and where it is. It never leaves the
 * page: moving it to another place of the document would stop the picture.
 */
export class Screen {
  readonly player: Player;
  /** The channel that is playing, for the next screen to begin with it. */
  private last: { list: string; channel: Channel } | null = null;
  /** Nothing else is on the TV. */
  private isWhole = false;
  private readonly video = document.createElement('video');

  constructor() {
    this.video.className = 'video';
    this.video.style.visibility = 'hidden';
    this.player = new Player(this.video);
    this.player.subscribe(() => {
      const { status } = this.player.getState();
      // Black beside the picture, and nothing before there is one.
      const hasPicture = ['playing', 'buffering', 'paused'].includes(status);
      this.video.className = hasPicture ? 'video video--on' : 'video';
    });
  }

  appendTo(layer: HTMLElement): void {
    layer.appendChild(this.video);
  }

  remove(): void {
    this.player.stop();
    this.video.remove();
  }

  place({ left, top, width, height }: Box, isWhole: boolean): void {
    const { style } = this.video;
    style.left = `${left}px`;
    style.top = `${top}px`;
    style.width = `${width}px`;
    style.height = `${height}px`;
    style.visibility = 'visible';
    this.isWhole = isWhole;
  }

  hide(): void {
    this.video.style.visibility = 'hidden';
    this.isWhole = false;
  }

  /** Whether an update of the list would dispute the TV with the picture. */
  isBusy(): boolean {
    const { status } = this.player.getState();
    return this.isWhole || ['tuning', 'buffering', 'reconnecting'].includes(status);
  }

  /** Another list may use the same identifiers. */
  getShown(list: string): Channel | null {
    return this.last?.list === list ? this.last.channel : null;
  }

  setShown(list: string, channel: Channel): void {
    this.last = { list, channel };
  }

  forget(): void {
    this.last = null;
  }
}
