import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { KEY } from '../../platform/keys';
import { focusElement, focusFirst } from '../focus/spatial';
import { useFormat, useNow } from '../format';
import { useListsState } from '../../state/ListsContext';
import { useBack, useNavigation, type Section } from '../navigation';
import { Icon } from './Icon';

const SECTIONS: readonly Section[] = ['home', 'live', 'movies', 'series', 'search', 'settings'];

function Menu({ active }: { active: Section }) {
  const { t } = useTranslation();
  const { openSection } = useNavigation();
  const menu = useRef<HTMLElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);

  /** Goes back to the item the user left, not to the closest one. */
  const leave = () => {
    if (cameFrom.current?.isConnected) focusElement(cameFrom.current);
    else if (menu.current?.parentElement) focusFirst(menu.current.parentElement);
  };
  useBack(leave, open);

  return (
    <nav
      ref={menu}
      className="menu"
      aria-label={t('menu.label')}
      data-focus-side=""
      data-focus-group=""
      onFocus={(event) => {
        setOpen(true);
        const from = event.relatedTarget;
        if (!(from instanceof HTMLElement) || event.currentTarget.contains(from)) return;
        cameFrom.current = from;
        // Coming back to this screen later also returns to that item.
        const id = from.closest<HTMLElement>('[data-focus-id]')?.dataset['focusId'];
        if (id) event.currentTarget.dataset['focusId'] = id;
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onMouseLeave={() => {
        if (open) leave();
      }}
      onKeyDown={(event) => {
        if (event.keyCode !== KEY.right) return;
        event.preventDefault();
        leave();
      }}
    >
      {SECTIONS.map((section) => (
        <button
          key={section}
          type="button"
          className={section === active ? 'menu__item menu__item--current' : 'menu__item'}
          aria-current={section === active ? 'page' : undefined}
          data-group-entry={section === active ? '' : undefined}
          onClick={() => openSection(section)}
        >
          <Icon name={section} />
          <span className="menu__label">{t(`menu.${section}`)}</span>
        </button>
      ))}
    </nav>
  );
}

function Clock() {
  const now = useNow();
  return <span className="page__clock">{useFormat().time(now)}</span>;
}

/** What is going on in the background, beside the clock. */
function Activity() {
  const { t } = useTranslation();
  const isUpdating = useListsState(
    // The first download has the whole screen for itself.
    ({ current, importing, catalog }) => catalog !== null && importing?.profile === current,
  );
  if (!isUpdating) return null;
  return <span className="page__activity">{t('lists.updating')}</span>;
}

/** A screen of the main menu. */
export function Page({ section, children }: { section: Section; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="page">
      <Menu active={section} />
      <main className="page__main">
        <header className="page__header">
          <h1 className="page__title">{t(`menu.${section}`)}</h1>
          <p className="page__status">
            <Activity />
            <Clock />
          </p>
        </header>
        {children}
      </main>
    </div>
  );
}
