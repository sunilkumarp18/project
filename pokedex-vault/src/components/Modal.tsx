import { AnimatePresence, motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialog';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: ReactNode;
  maxWidthClass?: string;
  className?: string;
  closeOnBackdrop?: boolean;
  zIndexClass?: string;
}

/** Accessible animated dialog rendered in a portal above the page. */
export function Modal({
  open,
  onClose,
  labelledBy,
  children,
  maxWidthClass = 'max-w-lg',
  className = '',
  closeOnBackdrop = true,
  zIndexClass = 'z-[70]',
}: ModalProps) {
  const dialogRef = useDialogFocus<HTMLDivElement>(open, onClose);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className={`fixed inset-0 overflow-y-auto ${zIndexClass}`}>
          <motion.div
            className="fixed inset-0 bg-[#070B0D]/75 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={closeOnBackdrop ? onClose : undefined}
            aria-hidden="true"
          />
          <div className="flex min-h-full items-center justify-center p-4 sm:p-6">
            <motion.div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={labelledBy}
              tabIndex={-1}
              initial={{ opacity: 0, y: 26, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 360, damping: 30, mass: 0.9 }}
              className={`relative z-10 w-full ${maxWidthClass} rounded-[28px] border border-line bg-card p-6 shadow-lift outline-none sm:p-8 ${className}`}
            >
              {children}
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
