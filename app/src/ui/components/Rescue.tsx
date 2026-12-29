import { Component, type ReactNode } from 'react';

interface Props {
  /** `isAgain` is true after an error: what was restored may be the cause. */
  children: (isAgain: boolean) => ReactNode;
  /** After an error that comes back at once. */
  fallback: (retry: () => void) => ReactNode;
  /** Something broke while drawing. Nothing of the error is passed on. */
  onError: () => void;
}

interface State {
  attempt: number;
  isBroken: boolean;
}

/** Errors closer than this are the same one, coming back. */
const AGAIN_MS = 5000;

/** Without this, an error in any screen would leave the TV blank. */
export class Rescue extends Component<Props, State> {
  override state: State = { attempt: 0, isBroken: false };
  private last = -Infinity;

  static getDerivedStateFromError(): Partial<State> {
    return { isBroken: true };
  }

  override componentDidCatch(): void {
    this.props.onError();
    const now = Date.now();
    const isSame = now - this.last < AGAIN_MS;
    this.last = now;
    if (!isSame) this.retry();
  }

  private readonly retry = () =>
    this.setState(({ attempt }) => ({ attempt: attempt + 1, isBroken: false }));

  override render(): ReactNode {
    const { attempt, isBroken } = this.state;
    if (isBroken) return this.props.fallback(this.retry);
    return (
      <div key={attempt} className="screen-host">
        {this.props.children(attempt > 0)}
      </div>
    );
  }
}
