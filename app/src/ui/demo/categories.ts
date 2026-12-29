import { useTranslation } from 'react-i18next';
import type { CategoryItem } from '../components/Categories';
import { ALL, FAVORITES } from './content';

/** Names of the lists stay as they are. Only the app's own are translated. */
export function useCategoryItems() {
  const { t } = useTranslation();
  return (categories: readonly string[]): CategoryItem[] =>
    categories.map((id) => ({
      id,
      name: id === ALL ? t('common.all') : id === FAVORITES ? t('common.favorites') : id,
    }));
}
