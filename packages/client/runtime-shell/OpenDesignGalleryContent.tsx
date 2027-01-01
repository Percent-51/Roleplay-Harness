import type { ComponentProps, Ref } from 'react';
import { OriginalWorksCard } from './OriginalWorksCard.tsx';

type CategoriesProps = {
  slotRef: Ref<HTMLDivElement>;
  items: { key: string; label: string; hint?: string }[];
  selected: string;
  onToggle: (key: string) => void;
};
export type GalleryCard = ComponentProps<typeof OriginalWorksCard> & { focused: boolean };
type WorldProps = { slotRef: Ref<HTMLDivElement>; cards: GalleryCard[] };

// 两个原槽分别挂载；分类与卡片之间的运行错误条仍由 Root 管理。
export function OpenDesignGalleryCategories({ slotRef, items, selected, onToggle }: CategoriesProps) {
  return <div ref={slotRef} className="rph-slot-contents">
    {items.map(pill => (
      <button
        key={pill.key}
        type="button"
        className="subtab-btn"
        role="tab"
        data-action="set-works-highlight"
        data-category={pill.key}
        aria-selected={selected === pill.key}
        onClick={() => onToggle(pill.key)}
      >
        {pill.label}
        {pill.hint && <span className="form-hint"> · {pill.hint}</span>}
      </button>
    ))}
  </div>;
}

export function OpenDesignGalleryWorld({ slotRef, cards }: WorldProps) {
  return <div ref={slotRef} className="rph-slot-contents">
    {cards.map(({ focused, ...card }) => (
      <div
        key={card.cardKey}
        className={`spatial-card-slot${focused ? ' is-focused' : ''}${card.isExpanded ? ' is-expanded-hero' : ''}${card.selectMode ? ' is-select-mode' : ''}${card.isSelected ? ' is-selected' : ''}`}
        data-card-id={card.cardKey}
      >
        <OriginalWorksCard {...card} />
      </div>
    ))}
  </div>;
}
