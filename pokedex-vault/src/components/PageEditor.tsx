import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { MediaTaskProvider, useMediaTaskTracker } from '../context/MediaTaskContext';
import { useToast } from '../context/ToastContext';
import { useAutosave, type SaveStatus } from '../hooks/useAutosave';
import {
  completeStoredPage,
  deleteMediaRecords,
  reopenStoredPage,
  savePageFields,
} from '../lib/db';
import type { PokemonType } from '../lib/pokemonTypes';
import type { CompletedWingInfo } from '../lib/regions';
import { loadSpriteWorlds } from '../lib/spriteWorld';
import { isKantoPage, loadAnimationLibrary } from '../lib/world';
import {
  collectMediaIdsFromFields,
  createEmptyArt,
  createEmptyCard,
  createEmptyOtherSprite,
  createEmptySpriteGroup,
  createEmptySpriteSlot,
  createEmptyVariant,
  formatPageNumber,
  getMissingSections,
  MAX_ART,
  MAX_CARDS,
  MAX_OTHER_SPRITES,
  MAX_SPRITE_GROUPS,
  MAX_SPRITES_PER_GROUP,
  MAX_VARIANTS,
  pickEditableFields,
} from '../lib/pages';
import type {
  ArtEntry,
  CardEntry,
  EditablePageFields,
  MediaRef,
  SpriteSlot,
  StoredPageStatus,
  VaultPage,
} from '../lib/types';
import { AutoTextarea } from './AutoTextarea';
import { CardSlot } from './CardSlot';
import { CompleteBar } from './CompleteBar';
import { CompleteModal } from './CompleteModal';
import { MediaSlot } from './MediaSlot';
import { OtherSpriteGrid } from './OtherSpriteGrid';
import { PageNavigation } from './PageNavigation';
import { PageReader } from './PageReader';
import { SectionCard } from './SectionCard';
import { SpriteGrid } from './SpriteGrid';
import { SpriteWorldSection } from './SpriteWorldSection';
import { StampCeremony } from './StampCeremony';
import { TypePickerField } from './TypePickerField';
import { UnlockOverlay } from './UnlockOverlay';
import { VariantGrid } from './VariantGrid';

interface PageEditorProps {
  page: VaultPage;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  flushRef: MutableRefObject<(() => Promise<void>) | null>;
  onNavigate: (targetPageId: number) => void;
  previousPageId: number | null;
  nextPageId: number | null;
  /** Lets the page shell block navigation while the stamp press is playing. */
  onCeremonyActiveChange: (active: boolean) => void;
}

interface PendingCeremony {
  pageId: number;
  completedAt: number;
  wing: CompletedWingInfo | null;
  nextPageId: number | null;
  waitedForModal: boolean;
}

function withoutKey<T extends object, K extends keyof T>(source: T, key: K): Omit<T, K> {
  const copy = { ...source };
  delete copy[key];
  return copy;
}

/**
 * The full Pokémon page editor. Text and media changes autosave through an
 * immediate queue; completing a page flushes first, seals this page, and
 * unlocks the next blank page in one transaction.
 */
export function PageEditor({
  page,
  editing,
  onEditingChange,
  flushRef,
  onNavigate,
  previousPageId,
  nextPageId,
  onCeremonyActiveChange,
}: PageEditorProps) {
  const toast = useToast();
  const pageId = page.id;

  const [draft, setDraft] = useState<EditablePageFields>(() => pickEditableFields(page));
  const draftRef = useRef(draft);
  const mediaTasks = useMediaTaskTracker();

  const [pageStatus, setPageStatus] = useState<StoredPageStatus>(page.status);
  const [completedAt, setCompletedAt] = useState<number | null>(page.completedAt);
  const [actionBusy, setActionBusy] = useState(false);
  const [completeModalOpen, setCompleteModalOpen] = useState(false);
  const [unlockTarget, setUnlockTarget] = useState<number | null>(null);
  const [ceremony, setCeremony] = useState<PendingCeremony | null>(null);

  // Every saved animation for this page (the first one is its main animation).
  const animationLibrary = useLiveQuery(() => loadAnimationLibrary(), []);
  const pageAnimations = useMemo(
    () => animationLibrary?.[String(pageId)] ?? [],
    [animationLibrary, pageId],
  );
  const spriteWorldsMap = useLiveQuery(() => loadSpriteWorlds(), []);
  const pageSpriteWorldCount = spriteWorldsMap?.[String(pageId)]?.length ?? 0;

  useEffect(() => {
    onCeremonyActiveChange(ceremony !== null);
  }, [ceremony, onCeremonyActiveChange]);

  useEffect(
    () => () => {
      onCeremonyActiveChange(false);
    },
    [onCeremonyActiveChange],
  );

  const pendingDeletesRef = useRef<Set<string>>(new Set());

  const saveFields = useCallback(
    async (fields: EditablePageFields) => {
      await savePageFields(pageId, fields);

      // Remove replaced/removed media only after the page points to the new state.
      const savedMediaIds = collectMediaIdsFromFields(fields);
      const candidates = Array.from(pendingDeletesRef.current).filter(
        (id) => !savedMediaIds.has(id),
      );
      if (candidates.length > 0) {
        candidates.forEach((id) => pendingDeletesRef.current.delete(id));
        try {
          await deleteMediaRecords(candidates);
        } catch {
          candidates.forEach((id) => pendingDeletesRef.current.add(id));
        }
      }
    },
    [pageId],
  );

  const autosave = useAutosave<EditablePageFields>({ save: saveFields });

  /**
   * Every draft change goes through here: the ref, React state, and the save
   * queue update together synchronously, so media callbacks and flush() never
   * see a stale draft, even before React re-renders.
   */
  const updateDraft = useCallback(
    (updater: (previous: EditablePageFields) => EditablePageFields) => {
      const next = updater(draftRef.current);
      draftRef.current = next;
      setDraft(next);
      autosave.schedule(next);
    },
    [autosave.schedule],
  );

  // Leaving, completing, or reopening waits for in-flight media first, so a
  // slot that is still downloading a file is not unmounted and discarded.
  const flushAll = useCallback(async () => {
    await mediaTasks.wait();
    await autosave.flush();
  }, [autosave.flush, mediaTasks]);

  useEffect(() => {
    flushRef.current = flushAll;
    return () => {
      if (flushRef.current === flushAll) flushRef.current = null;
    };
  }, [flushAll, flushRef]);

  const previousSaveStatusRef = useRef<SaveStatus>(autosave.status);
  useEffect(() => {
    if (autosave.status === 'error' && previousSaveStatusRef.current !== 'error') {
      toast.error('Could not save your changes. Check browser storage, then choose Retry.');
    }
    previousSaveStatusRef.current = autosave.status;
  }, [autosave.status, toast]);

  /* ------------------------------ field helpers ----------------------------- */

  const updateField = <K extends keyof EditablePageFields>(
    key: K,
    value: EditablePageFields[K],
  ) => {
    updateDraft((previous) => ({ ...previous, [key]: value }));
  };

  const markReplaced = (oldRef: MediaRef | undefined, newId?: string) => {
    if (oldRef && oldRef.id !== newId) pendingDeletesRef.current.add(oldRef.id);
  };

  const markRemoved = (ref: MediaRef | undefined) => {
    if (ref) pendingDeletesRef.current.add(ref.id);
  };

  /* --------------------------------- name image ------------------------------ */

  const setNameImage = (ref: MediaRef) => {
    markReplaced(draftRef.current.nameImage, ref.id);
    updateDraft((previous) => ({ ...previous, nameImage: ref }));
  };

  const removeNameImage = () => {
    markRemoved(draftRef.current.nameImage);
    updateDraft((previous) => withoutKey(previous, 'nameImage'));
  };

  /* ------------------------------ sprite groups ----------------------------- */

  const addSpriteGroup = () => {
    if (draftRef.current.spriteGroups.length >= MAX_SPRITE_GROUPS) return;
    const group = createEmptySpriteGroup();
    updateDraft((previous) => ({
      ...previous,
      spriteGroups: [...previous.spriteGroups, group],
    }));
  };

  const removeSpriteGroup = (groupId: string) => {
    const current = draftRef.current.spriteGroups;
    if (current.length <= 1) return;
    const target = current.find((group) => group.id === groupId);
    if (target) {
      for (const slot of target.slots) markRemoved(slot.image);
    }
    updateDraft((previous) => ({
      ...previous,
      spriteGroups: previous.spriteGroups.filter((group) => group.id !== groupId),
    }));
  };

  const setSpriteGroupLabel = (groupId: string, label: string) => {
    updateDraft((previous) => ({
      ...previous,
      spriteGroups: previous.spriteGroups.map((group) =>
        group.id === groupId ? { ...group, label } : group,
      ),
    }));
  };

  const addSpriteSlot = (groupId: string) => {
    const target = draftRef.current.spriteGroups.find((group) => group.id === groupId);
    if (!target || target.slots.length >= MAX_SPRITES_PER_GROUP) return;
    const slot = createEmptySpriteSlot();
    updateDraft((previous) => ({
      ...previous,
      spriteGroups: previous.spriteGroups.map((group) =>
        group.id === groupId ? { ...group, slots: [...group.slots, slot] } : group,
      ),
    }));
  };

  const removeSpriteSlot = (groupId: string, slotId: string) => {
    const target = draftRef.current.spriteGroups.find((group) => group.id === groupId);
    if (!target || target.slots.length <= 1) return;
    const slot = target.slots.find((candidate) => candidate.id === slotId);
    markRemoved(slot?.image);
    updateDraft((previous) => ({
      ...previous,
      spriteGroups: previous.spriteGroups.map((group) =>
        group.id === groupId
          ? { ...group, slots: group.slots.filter((candidate) => candidate.id !== slotId) }
          : group,
      ),
    }));
  };

  const setSpriteMedia = (groupId: string, slotId: string, ref: MediaRef) => {
    const target = draftRef.current.spriteGroups
      .find((group) => group.id === groupId)
      ?.slots.find((slot) => slot.id === slotId);
    markReplaced(target?.image, ref.id);
    updateDraft((previous) => ({
      ...previous,
      spriteGroups: previous.spriteGroups.map((group) =>
        group.id === groupId
          ? {
              ...group,
              slots: group.slots.map((slot) =>
                slot.id === slotId ? { ...slot, image: ref } : slot,
              ),
            }
          : group,
      ),
    }));
  };

  const removeSpriteMedia = (groupId: string, slotId: string) => {
    // The trash icon always clears the image and keeps the box. Use the
    // separate Remove box button to take away an extra box.
    const target = draftRef.current.spriteGroups
      .find((group) => group.id === groupId)
      ?.slots.find((slot) => slot.id === slotId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      spriteGroups: previous.spriteGroups.map((group) => {
        if (group.id !== groupId) return group;
        return {
          ...group,
          slots: group.slots.map((slot) => {
            if (slot.id !== slotId) return slot;
            const next: SpriteSlot = { id: slot.id };
            return next;
          }),
        };
      }),
    }));
  };

  /* ------------------------------ other sprites ----------------------------- */

  const addOtherSprite = () => {
    if (draftRef.current.otherSprites.length >= MAX_OTHER_SPRITES) return;
    const slot = createEmptyOtherSprite();
    updateDraft((previous) => ({
      ...previous,
      otherSprites: [...previous.otherSprites, slot],
    }));
  };

  const removeOtherSpriteSlot = (slotId: string) => {
    const current = draftRef.current.otherSprites;
    if (current.length <= 1) return;
    const target = current.find((slot) => slot.id === slotId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      otherSprites: previous.otherSprites.filter((slot) => slot.id !== slotId),
    }));
  };

  const setOtherSpriteMedia = (slotId: string, ref: MediaRef) => {
    const target = draftRef.current.otherSprites.find((slot) => slot.id === slotId);
    markReplaced(target?.image, ref.id);
    updateDraft((previous) => ({
      ...previous,
      otherSprites: previous.otherSprites.map((slot) =>
        slot.id === slotId ? { ...slot, image: ref } : slot,
      ),
    }));
  };

  const removeOtherSpriteMedia = (slotId: string) => {
    const target = draftRef.current.otherSprites.find((slot) => slot.id === slotId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      otherSprites: previous.otherSprites.map((slot) => {
        if (slot.id !== slotId) return slot;
        const next: SpriteSlot = { id: slot.id };
        return next;
      }),
    }));
  };

  /* --------------------------------- variants -------------------------------- */

  const addVariant = () => {
    if (draftRef.current.variants.length >= MAX_VARIANTS) return;
    const variant = createEmptyVariant();
    updateDraft((previous) => ({ ...previous, variants: [...previous.variants, variant] }));
  };

  const removeVariantSlot = (variantId: string) => {
    const current = draftRef.current.variants;
    if (current.length <= 1) return;
    const target = current.find((variant) => variant.id === variantId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      variants: previous.variants.filter((variant) => variant.id !== variantId),
    }));
  };

  const setVariantImage = (variantId: string, ref: MediaRef) => {
    const target = draftRef.current.variants.find((variant) => variant.id === variantId);
    markReplaced(target?.image, ref.id);
    updateDraft((previous) => ({
      ...previous,
      variants: previous.variants.map((variant) =>
        variant.id === variantId ? { ...variant, image: ref } : variant,
      ),
    }));
  };

  const removeVariantImage = (variantId: string) => {
    const target = draftRef.current.variants.find((variant) => variant.id === variantId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      variants: previous.variants.map((variant) => {
        if (variant.id !== variantId) return variant;
        return withoutKey(variant, 'image');
      }),
    }));
  };

  const setVariantLabel = (variantId: string, label: string) => {
    updateDraft((previous) => ({
      ...previous,
      variants: previous.variants.map((variant) =>
        variant.id === variantId ? { ...variant, label } : variant,
      ),
    }));
  };

  const setVariantTypes = (variantId: string, types: PokemonType[]) => {
    updateDraft((previous) => ({
      ...previous,
      variants: previous.variants.map((variant) =>
        variant.id === variantId ? { ...variant, types } : variant,
      ),
    }));
  };

  /* ----------------------------------- cards --------------------------------- */

  const addCard = () => {
    if (draftRef.current.cards.length >= MAX_CARDS) return;
    updateDraft((previous) => ({ ...previous, cards: [...previous.cards, createEmptyCard()] }));
  };

  const removeCard = (cardId: string) => {
    const current = draftRef.current.cards;
    if (current.length <= 1) return;
    const target = current.find((card) => card.id === cardId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      cards: previous.cards.filter((card) => card.id !== cardId),
    }));
  };

  const setCardImage = (cardId: string, ref: MediaRef) => {
    const target = draftRef.current.cards.find((card) => card.id === cardId);
    markReplaced(target?.image, ref.id);
    updateDraft((previous) => ({
      ...previous,
      cards: previous.cards.map((card) =>
        card.id === cardId ? { ...card, image: ref } : card,
      ),
    }));
  };

  const removeCardImage = (cardId: string) => {
    const target = draftRef.current.cards.find((card) => card.id === cardId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      cards: previous.cards.map((card) => {
        if (card.id !== cardId) return card;
        return withoutKey(card, 'image');
      }),
    }));
  };

  const updateCard = (cardId: string, patch: Partial<Pick<CardEntry, 'label' | 'name' | 'rarity'>>) => {
    updateDraft((previous) => ({
      ...previous,
      cards: previous.cards.map((card) =>
        card.id === cardId ? { ...card, ...patch } : card,
      ),
    }));
  };

  const trimCardField = (cardId: string, field: 'label' | 'name') => {
    const target = draftRef.current.cards.find((card) => card.id === cardId);
    if (!target) return;
    const value = target[field] ?? '';
    const trimmed = value.trim();
    if (value === trimmed) return;
    const patch: Partial<Pick<CardEntry, 'label' | 'name'>> = {};
    patch[field] = trimmed;
    updateCard(cardId, patch);
  };

  /* ----------------------------------- art ---------------------------------- */

  const addArt = () => {
    if (draftRef.current.art.length >= MAX_ART) return;
    const entry = createEmptyArt();
    updateDraft((previous) => ({ ...previous, art: [...previous.art, entry] }));
  };

  const removeArtSlot = (artId: string) => {
    const current = draftRef.current.art;
    if (current.length <= 1) return;
    const target = current.find((entry) => entry.id === artId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      art: previous.art.filter((entry) => entry.id !== artId),
    }));
  };

  const setArtImage = (artId: string, ref: MediaRef) => {
    const target = draftRef.current.art.find((entry) => entry.id === artId);
    markReplaced(target?.image, ref.id);
    updateDraft((previous) => ({
      ...previous,
      art: previous.art.map((entry) =>
        entry.id === artId ? { ...entry, image: ref } : entry,
      ),
    }));
  };

  const removeArtImage = (artId: string) => {
    const target = draftRef.current.art.find((entry) => entry.id === artId);
    markRemoved(target?.image);
    updateDraft((previous) => ({
      ...previous,
      art: previous.art.map((entry) => {
        if (entry.id !== artId) return entry;
        const next: ArtEntry = { id: entry.id };
        return next;
      }),
    }));
  };

  /* ---------------------------------- anime --------------------------------- */

  const setAnimeImage = (ref: MediaRef) => {
    markReplaced(draftRef.current.anime.image, ref.id);
    updateDraft((previous) => ({
      ...previous,
      anime: { image: ref },
    }));
  };

  const removeAnimeImage = () => {
    markRemoved(draftRef.current.anime.image);
    updateDraft((previous) => ({
      ...previous,
      anime: {},
    }));
  };

  /* --------------------------- completion / reopen -------------------------- */

  const canComplete = draft.name.trim().length > 0;
  const missingSections = useMemo(() => getMissingSections(draft), [draft]);

  const commitCompletion = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await flushAll();
      const snapshot = draftRef.current;
      if (!snapshot.name.trim()) {
        toast.error('Add a name before completing this page.');
        setCompleteModalOpen(false);
        return;
      }

      const result = await completeStoredPage(pageId, snapshot);
      const stampTime = result.page.completedAt ?? Date.now();

      setCompletedAt(stampTime);
      setPageStatus('complete');
      setCompleteModalOpen(false);
      onEditingChange(false);
      setCeremony({
        pageId,
        completedAt: stampTime,
        wing: result.wing,
        nextPageId: result.createdNext ? result.nextPageId : null,
        waitedForModal: completeModalOpen,
      });
    } catch {
      toast.error(
        'Could not complete this page. Check browser storage, then try again.',
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleCompleteClick = () => {
    if (actionBusy || !draftRef.current.name.trim()) return;
    const missing = getMissingSections(draftRef.current);
    if (missing.length > 0) {
      setCompleteModalOpen(true);
      return;
    }
    void commitCompletion();
  };

  const handleReopen = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await flushAll();
      await reopenStoredPage(pageId);
      setPageStatus('in_progress');
      setCompletedAt(null);
      toast.info(`Page ${formatPageNumber(pageId)} is open for editing again.`);
    } catch {
      toast.error('Could not reopen this page. Check browser storage, then try again.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRetrySave = () => {
    void autosave.retry().catch(() => undefined);
  };

  // Tells the collector what happened to this page in Kanto once the
  // completion ceremony is finished. Kanto pages only.
  const announceKantoEntry = useCallback(
    async (completedPageId: number) => {
      if (!isKantoPage(completedPageId)) return;
      try {
        const animations = await loadAnimationLibrary();
        const name =
          draftRef.current.name.trim() || `Page ${formatPageNumber(completedPageId)}`;
        if ((animations[String(completedPageId)] ?? []).length > 0) {
          toast.success(`${name} is walking in Kanto now. Open The world to see it.`);
        } else {
          toast.info(
            `${name} is complete. Cut a walk sheet in the Sprite Studio to let it enter Kanto.`,
          );
        }
      } catch {
        // The Kanto hint is a bonus; the page is already complete.
      }
    },
    [toast],
  );

  const stayAfterUnlock = useCallback(() => {
    setUnlockTarget(null);
    void announceKantoEntry(pageId);
  }, [announceKantoEntry, pageId]);

  const openUnlockedPage = () => {
    if (unlockTarget === null) return;
    const target = unlockTarget;
    setUnlockTarget(null);
    void announceKantoEntry(pageId);
    onNavigate(target);
  };

  const finishCeremony = () => {
    const current = ceremony;
    if (!current) return;
    setCeremony(null);
    if (current.nextPageId !== null) {
      setUnlockTarget(current.nextPageId);
    } else {
      toast.success(
        current.wing
          ? `${current.wing.region.name} Wing complete. Page ${formatPageNumber(current.pageId)} is marked complete.`
          : `Page ${formatPageNumber(current.pageId)} is marked complete.`,
      );
      void announceKantoEntry(current.pageId);
    }
  };

  const pageNavigation = (
    <PageNavigation
      pageId={pageId}
      previousPageId={previousPageId}
      nextPageId={nextPageId}
      onNavigate={(targetId) => void onNavigate(targetId)}
    />
  );

  return (
    <>
      {!editing ? (
        <PageReader
          page={draft}
          pageId={pageId}
          completedAt={pageStatus === 'complete' ? completedAt : null}
          stampPressKey={
            ceremony && ceremony.pageId === pageId ? ceremony.completedAt : null
          }
          stampPressWaitForModal={ceremony?.waitedForModal ?? true}
          animations={pageAnimations}
          spriteWorldCount={pageSpriteWorldCount}
          footer={pageNavigation}
        />
      ) : null}
      {editing ? (
      <MediaTaskProvider tracker={mediaTasks}>
        <div className="mx-auto w-full max-w-[1180px] px-4 pb-8 pt-6 sm:px-6 sm:pt-8 lg:px-8">
          <div className="space-y-5 sm:space-y-6">
            {/* 01 — NAME, TYPE, DESCRIPTION, AND IMAGE BESIDE THEM */}
            <SectionCard index={1} title="Name">
              <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_236px] sm:items-start lg:grid-cols-[minmax(0,1fr)_280px]">
                <div className="min-w-0">
                  <label htmlFor="page-name" className="sr-only">
                    Name
                  </label>
                  <input
                    id="page-name"
                    type="text"
                    value={draft.name}
                    onChange={(event) => updateField('name', event.target.value)}
                    placeholder="Add Name / Title..."
                    autoComplete="off"
                    spellCheck={false}
                    className="vault-name-field"
                  />

                  <div className="mt-3.5">
                    <TypePickerField
                      types={draft.types}
                      onChange={(types) => updateField('types', types)}
                    />
                  </div>

                  <div className="mt-4">
                    <label
                      htmlFor="page-description"
                      className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-muted"
                    >
                      Description
                    </label>
                    <AutoTextarea
                      id="page-description"
                      value={draft.description}
                      onChange={(event) => updateField('description', event.target.value)}
                      placeholder="Write a description..."
                      className="vault-field min-h-[160px] text-[15px] leading-[1.7]"
                    />
                  </div>
                </div>

                <div className="mx-auto w-full max-w-[300px] sm:max-w-none">
                  <MediaSlot
                    slotId="name-image"
                    label="Name image"
                    media={draft.nameImage}
                    aspect="art"
                    fit="natural"
                    naturalMaxVh={38}
                    className="mx-auto"
                    emptyLabel="Add image"
                    onChange={setNameImage}
                    onRemove={removeNameImage}
                  />
                </div>
              </div>
            </SectionCard>

            {/* 02 — VARIANTS (optional) */}
            <SectionCard index={2} title="Variants">
              <VariantGrid
                variants={draft.variants}
                onAdd={addVariant}
                onRemoveSlot={removeVariantSlot}
                onImageChange={setVariantImage}
                onImageRemove={removeVariantImage}
                onLabelChange={setVariantLabel}
                onTypesChange={setVariantTypes}
              />
            </SectionCard>

            {/* 03 — SPRITES */}
            <SectionCard index={3} title="Sprites">
              <SpriteGrid
                groups={draft.spriteGroups}
                onLabelChange={setSpriteGroupLabel}
                onAddGroup={addSpriteGroup}
                onRemoveGroup={removeSpriteGroup}
                onAddSlot={addSpriteSlot}
                onRemoveSlot={removeSpriteSlot}
                onSpriteChange={setSpriteMedia}
                onSpriteRemove={removeSpriteMedia}
              />
            </SectionCard>

            {/* 04 — OTHER SPRITES (side games, no group names) */}
            <SectionCard index={4} title="Other Sprites">
              <p className="mb-3 text-[11.5px] font-medium leading-relaxed text-ink-muted">
                Sprites from the side games. Add as many boxes as you need; no group names.
              </p>
              <OtherSpriteGrid
                slots={draft.otherSprites}
                canRemoveSlot={draft.otherSprites.length > 1}
                onAdd={addOtherSprite}
                onRemoveSlot={removeOtherSpriteSlot}
                onImageChange={setOtherSpriteMedia}
                onImageRemove={removeOtherSpriteMedia}
              />
            </SectionCard>

            {/* 05 — CARDS */}
            <SectionCard index={5} title="Cards">
              <div className="card-slot-grid">
                {draft.cards.map((card, index) => (
                  <CardSlot
                    key={card.id}
                    card={card}
                    index={index}
                    canRemoveSlot={draft.cards.length > 1}
                    onRemoveSlot={() => removeCard(card.id)}
                    onImageChange={(ref) => setCardImage(card.id, ref)}
                    onImageRemove={() => removeCardImage(card.id)}
                    onHeadingChange={(label) => updateCard(card.id, { label })}
                    onHeadingBlur={() => trimCardField(card.id, 'label')}
                    onNameChange={(name) => updateCard(card.id, { name })}
                    onNameBlur={() => trimCardField(card.id, 'name')}
                    onRarityChange={(rarity) => updateCard(card.id, { rarity })}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={addCard}
                disabled={draft.cards.length >= MAX_CARDS}
                className="mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-dashed border-line bg-surface/45 px-4 text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border-line-soft disabled:bg-surface/30 disabled:text-ink-faint disabled:hover:border-line-soft disabled:hover:bg-surface/30 disabled:hover:text-ink-faint"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                {draft.cards.length >= MAX_CARDS
                  ? `Card limit reached (${MAX_CARDS})`
                  : 'Add card'}
              </button>
            </SectionCard>

            {/* 06 — ANIME */}
            <SectionCard index={6} title="Anime">
              <div className="mx-auto w-full max-w-[560px]">
                <MediaSlot
                  slotId="anime-photo"
                  label="Anime image"
                  media={draft.anime.image}
                  aspect="photo"
                  fit="natural"
                  className="mx-auto"
                  emptyLabel="Add image"
                  onChange={setAnimeImage}
                  onRemove={removeAnimeImage}
                />
              </div>
            </SectionCard>

            {/* 07 — SPRITE WORLD (auto map from the page's name, types, description) */}
            <SectionCard index={7} title="Sprite World">
              <SpriteWorldSection
                pageId={pageId}
                name={draft.name}
                types={draft.types}
                description={draft.description}
                variants={draft.variants}
                animations={pageAnimations}
              />
            </SectionCard>

            {/* 08 — ART */}
            <SectionCard index={8} title="Art">
              <div className="art-slot-grid">
                {draft.art.map((entry: ArtEntry, index: number) => {
                  const artNumber = String(index + 1).padStart(2, '0');
                  return (
                    <div key={entry.id} className="art-slot-card">
                      <MediaSlot
                        slotId={`art-${entry.id}`}
                        label={`Art ${artNumber}`}
                        media={entry.image}
                        aspect="art"
                        fit="natural"
                        className="mx-auto"
                        emptyLabel="Add image"
                        onChange={(ref) => setArtImage(entry.id, ref)}
                        onRemove={() => removeArtImage(entry.id)}
                      />
                      {draft.art.length > 1 ? (
                        <div className="mt-2.5 flex justify-center">
                          <button
                            type="button"
                            onClick={() => removeArtSlot(entry.id)}
                            title={`Remove art box ${artNumber}`}
                            aria-label={`Remove art box ${artNumber}`}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-line/70 px-3 text-[9px] font-extrabold uppercase tracking-[0.08em] text-ink-muted transition hover:border-coral/50 hover:bg-coral-soft hover:text-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/40"
                          >
                            <X className="h-3 w-3" strokeWidth={2.6} aria-hidden="true" />
                            Remove box
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  onClick={addArt}
                  disabled={draft.art.length >= MAX_ART}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-dashed border-line bg-surface/45 px-4 text-[10px] font-extrabold uppercase tracking-[0.11em] text-ink-soft transition hover:border-steel-soft hover:bg-surface-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-steel/45 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border-line-soft disabled:bg-surface/30 disabled:text-ink-faint disabled:hover:border-line-soft disabled:hover:bg-surface/30 disabled:hover:text-ink-faint"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                  {draft.art.length >= MAX_ART
                    ? `Art limit reached (${MAX_ART})`
                    : 'Add art'}
                </button>
              </div>
            </SectionCard>
          </div>
          <div className="mt-6 sm:mt-8">{pageNavigation}</div>
        </div>
      </MediaTaskProvider>
      ) : null}

      {editing ? (
        <CompleteBar
          status={pageStatus}
          saveStatus={autosave.status}
          canComplete={canComplete}
          busy={actionBusy}
          onComplete={handleCompleteClick}
          onReopen={() => void handleReopen()}
          onRetrySave={handleRetrySave}
        />
      ) : null}

      <CompleteModal
        open={completeModalOpen}
        pageId={pageId}
        missing={missingSections}
        busy={actionBusy}
        onCancel={() => setCompleteModalOpen(false)}
        onConfirm={() => void commitCompletion()}
      />

      <StampCeremony
        open={ceremony !== null}
        pageId={ceremony?.pageId ?? pageId}
        completedAt={ceremony?.completedAt ?? completedAt ?? 0}
        wing={ceremony?.wing ?? null}
        waitedForModal={ceremony?.waitedForModal ?? true}
        onDone={finishCeremony}
      />

      <UnlockOverlay
        nextPageId={unlockTarget}
        currentPageId={pageId}
        onStay={stayAfterUnlock}
        onOpenNext={openUnlockedPage}
      />
    </>
  );
}
