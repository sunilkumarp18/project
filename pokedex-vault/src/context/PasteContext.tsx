import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { isEditableElement } from '../lib/clipboard';

type PasteHandler = (data: DataTransfer) => void;

interface PasteRegistry {
  register: (id: string, handler: PasteHandler) => () => void;
}

const PasteContext = createContext<PasteRegistry | null>(null);

/**
 * Routes Ctrl/Cmd+V to the focused or hovered media slot.
 *
 * The focus and hover targets are read from the DOM at paste time
 * (document.activeElement and CSS :hover) rather than cached from events.
 * That means a focused button that disappears after a slot fills, or a
 * pointer that moved onto an embedded player, can never leave a stale target.
 *
 * A focused text field keeps normal paste for all text and links. Only a
 * copied binary image file bypasses a focused text field and goes to the
 * hovered media slot.
 */
export function PasteTargetProvider({ children }: { children: ReactNode }) {
  const handlersRef = useRef(new Map<string, PasteHandler>());

  const registry = useMemo<PasteRegistry>(
    () => ({
      register(id, handler) {
        handlersRef.current.set(id, handler);
        return () => {
          if (handlersRef.current.get(id) === handler) {
            handlersRef.current.delete(id);
          }
        };
      },
    }),
    [],
  );

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      const activeElement =
        document.activeElement instanceof Element ? document.activeElement : null;
      const eventTarget = event.target instanceof Element ? event.target : null;
      const focusedSlot =
        activeElement?.closest('[data-paste-slot]')?.getAttribute('data-paste-slot') ?? null;
      const hoveredSlot =
        document
          .querySelector('[data-paste-slot]:hover')
          ?.getAttribute('data-paste-slot') ?? null;
      const slotId = focusedSlot ?? hoveredSlot;
      if (!slotId) return;

      const handler = handlersRef.current.get(slotId);
      if (!handler) return;

      const data =
        event.clipboardData ??
        (window as unknown as { clipboardData?: DataTransfer }).clipboardData;
      if (!data) return;

      const hasFiles = (data.files?.length ?? 0) > 0;
      const editable = isEditableElement(eventTarget)
        ? eventTarget
        : isEditableElement(activeElement)
          ? activeElement
          : null;

      // A focused text field owns ordinary text, HTML, and link paste. Only a
      // copied binary image file bypasses it and goes to the hovered slot.
      if (editable && !hasFiles) return;

      event.preventDefault();
      handler(data);
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  return <PasteContext.Provider value={registry}>{children}</PasteContext.Provider>;
}

export interface PasteTargetProps {
  'data-paste-slot': string;
}

/** Registers a media slot as a paste target and marks its root element. */
export function usePasteTarget(slotId: string, handler: PasteHandler): PasteTargetProps {
  const registry = useContext(PasteContext);
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!registry) return;
    return registry.register(slotId, (data) => handlerRef.current(data));
  }, [registry, slotId]);

  return useMemo<PasteTargetProps>(() => ({ 'data-paste-slot': slotId }), [slotId]);
}
