import { ChatIcon, PhoneIcon } from "./Icons";

/** Call and Message, pinned to the bottom of the screen on phones. */
export function MobileBar({ tel, messengerUrl }: { tel: string; messengerUrl: string }) {
  if (!tel && !messengerUrl) return null;
  return (
    <nav
      aria-label="Quick contact"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <div className="flex gap-2 p-2">
        {tel && (
          <a href={tel} className="btn btn-secondary flex-1 bg-surface">
            <PhoneIcon className="size-5" />
            Call
          </a>
        )}
        {messengerUrl && (
          <a
            href={messengerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary flex-1"
          >
            <ChatIcon className="size-5" />
            Message
          </a>
        )}
      </div>
    </nav>
  );
}
