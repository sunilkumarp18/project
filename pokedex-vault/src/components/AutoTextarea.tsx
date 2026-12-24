import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from '../lib/cx';

type AutoTextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

/** A textarea that grows smoothly with its content. */
export const AutoTextarea = forwardRef<HTMLTextAreaElement, AutoTextareaProps>(
  function AutoTextarea({ value, className, ...rest }, forwardedRef) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

    const setRefs = useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const resize = useCallback(() => {
      const element = innerRef.current;
      if (!element) return;
      element.style.height = 'auto';
      element.style.height = `${element.scrollHeight}px`;
    }, []);

    useLayoutEffect(() => {
      resize();
    }, [value, resize]);

    useEffect(() => {
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }, [resize]);

    return (
      <textarea
        ref={setRefs}
        value={value}
        onChange={rest.onChange}
        className={cx('resize-none overflow-hidden', className)}
        {...rest}
      />
    );
  },
);
