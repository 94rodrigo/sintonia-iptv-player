import { useTranslation } from 'react-i18next';
import { ALL, FAVORITES } from '../demo/content';
import { moveFocus } from '../focus/spatial';
import { VirtualGrid } from './VirtualGrid';

/** Names from the provider stay as they are. Only the app's own are translated. */
export function useCategoryName() {
  const { t } = useTranslation();
  return (category: string) =>
    category === ALL ? t('common.all') : category === FAVORITES ? t('common.favorites') : category;
}

interface Props {
  categories: readonly string[];
  current: string;
  /** Takes the focus first, when there is nothing beside it. */
  autoFocus: boolean;
  onChange: (category: string) => void;
}

export function Categories({ categories, current, autoFocus, onChange }: Props) {
  const { t } = useTranslation();
  const nameOf = useCategoryName();
  const change = (index: number) => onChange(categories[index] ?? ALL);
  return (
    <div className="browse__categories">
      <VirtualGrid
        name="categories"
        label={t('common.categories')}
        count={categories.length}
        rowHeight={76}
        visibleRows={11}
        restingRow={5}
        initial={categories.indexOf(current)}
        chosen={categories.indexOf(current)}
        autoFocus={autoFocus}
        onActive={change}
        onSelect={(index) => {
          if (categories[index] === current) moveFocus('right');
          else change(index);
        }}
        renderItem={(index) => (
          <div className="category">
            <span className="category__name">{nameOf(categories[index] ?? ALL)}</span>
          </div>
        )}
      />
    </div>
  );
}
