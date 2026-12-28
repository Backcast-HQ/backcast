import { NotFoundTitle } from "../../../components/not-found-title.tsx";
import { UnsubscribeFrame } from "../../../components/unsubscribe-frame.tsx";

/** Any unsubscribe link that isn't one: mistyped, cut short, or for a workspace that's gone. */
export default function UnsubscribeNotFound() {
  return (
    <UnsubscribeFrame title="This link doesn't work">
      <p className="max-w-[65ch] text-sm text-text-2">
        It may have been copied only in part. Open the link in the email itself, or reply to whoever
        sent it and ask them to stop.
      </p>
      <NotFoundTitle title="Link not found" />
    </UnsubscribeFrame>
  );
}
