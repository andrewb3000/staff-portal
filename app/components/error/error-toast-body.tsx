import type { ToastErrorDescription } from './describe-toast-error';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { t } from '@lingui/core/macro';
import { ChevronRightIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

/** How long a copy confirmation (or failure) stays on screen. */
const COPY_FEEDBACK_MS = 2000;

type CopyState = 'idle' | 'copied' | 'failed';

type ErrorDetails = Pick<ToastErrorDescription, 'detail' | 'requestId'>;

type ErrorToastBodyProps = Omit<ToastErrorDescription, 'title'> & {
  /** Controlled open state; `toastApiError` owns it so the toast can resize. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

/**
 * The body of an error toast: the plain message, then a "Show details"
 * toggle that opens the raw text and request ID with a copy button. Colours
 * come from the toast's own text colour, so it fits every toast variant and
 * both themes. Error toasts stay until dismissed, so the toggle is usable.
 */
export function ErrorToastBody({
  message,
  detail,
  requestId,
  open: openProp,
  onOpenChange,
}: ErrorToastBodyProps) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const panelId = useId();

  const toggle = () => {
    if (openProp === undefined) setOpenState(!open);
    onOpenChange?.(!open);
  };

  return (
    <div className="flex flex-col gap-1">
      {message ? <div>{message}</div> : null}
      {detail || requestId ? (
        <div className="flex flex-col">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={toggle}
            className="inline-flex w-fit items-center gap-1 font-medium underline-offset-2 hover:underline">
            <ChevronRightIcon
              aria-hidden
              className={cn('size-3 transition-transform', open && 'rotate-90')}
            />
            {open ? t`Hide details` : t`Show details`}
          </button>
          <ErrorToastDetails id={panelId} open={open} detail={detail} requestId={requestId} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The panel behind "Show details". It stays in the page while closed so the
 * toggle's aria-controls always points at it.
 */
function ErrorToastDetails({
  id,
  open,
  detail,
  requestId,
}: ErrorDetails & { id: string; open: boolean }) {
  const [copyState, setCopyState] = useCopyState();
  const copyText = [detail, requestId ? t`Request ID ${requestId}` : undefined]
    .filter(Boolean)
    .join('\n');

  const copyLabel = {
    idle: t`Copy details`,
    copied: t`Copied`,
    failed: t`Couldn't copy`,
  }[copyState];

  return (
    <div id={id} hidden={!open} className="mt-2 min-w-0 flex-col gap-1.5 [&:not([hidden])]:flex">
      {detail ? (
        <Text
          as="div"
          size="3xs"
          data-e2e="error-toast-detail"
          className="max-h-24 overflow-auto rounded-md border border-current/40 px-2.5 py-2 font-mono leading-normal [overflow-wrap:anywhere]">
          {detail}
        </Text>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        {requestId ? (
          <Text as="span" size="3xs">
            {t`Request ID ${requestId}`}
          </Text>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => {
            Promise.resolve()
              .then(() => navigator.clipboard.writeText(copyText))
              .then(() => setCopyState('copied'))
              .catch(() => setCopyState('failed'));
          }}
          className="rounded-md bg-current/10 px-2.5 py-1 font-medium transition-opacity hover:opacity-80">
          {copyLabel}
        </button>
      </div>
    </div>
  );
}

/** The copy button's state, which returns to idle after the feedback window. */
function useCopyState() {
  const [state, setState] = useState<CopyState>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [state]);
  return [state, setState] as const;
}
