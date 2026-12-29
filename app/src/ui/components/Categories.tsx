import { useTranslation } from 'react-i18next';
import { moveFocus } from '../focus/spatial';
import { VirtualGrid } from './VirtualGrid';

export interface CategoryItem {
  /** Null stands for the whole list. */
  id: string | null;
  name: string;
}

interface Props {
  categories: readonly CategoryItem[];
  current: string | null;
  /** Takes the focus first, when there is nothing beside it. */
  autoFocus: boolean;
  onChange: (category: string | null) => void;
}

/** Around what fits in one line. Capitals take more room. */
const LONG_NAME = 18;
const widthOf = (name: string) => name.length + (name.match(/\p{Lu}/gu)?.length ?? 0) / 4;
const nameClass = (name = '') =>
  widthOf(name) > LONG_NAME ? 'category__name category__name--long' : 'category__name';

export function Categories({ categories, current, autoFocus, onChange }: Props) {
  const { t } = useTranslation();
  const position = Math.max(
    0,
    categories.findIndex(({ id }) => id === current),
  );
  const change = (index: number) => onChange(categories[index]?.id ?? null);
  return (
    <div className="browse__categories">
      {/* The whole name, which may not fit in the list. */}
      {current !== null && <p className="browse__current">{categories[position]?.name}</p>}
      <VirtualGrid
        name="categories"
        label={t('common.categories')}
        count={categories.length}
        rowHeight={76}
        visibleRows={11}
        restingRow={5}
        initial={position}
        chosen={position}
        autoFocus={autoFocus}
        onActive={change}
        onSelect={(index) => {
          if (index === position) moveFocus('right');
          else change(index);
        }}
        renderItem={(index) => (
          <div className="category">
            <span className={nameClass(categories[index]?.name)}>{categories[index]?.name}</span>
          </div>
        )}
      />
    </div>
  );
}
