import { useEffect, useState } from "react";
import { type AssistantAttachment, MAX_ATTACHMENTS, type NewAttachment, attachmentKind, attachmentProblem, formatBytes, mediaTypeOf } from "../shared/attachments";
import { readableError } from "./CalendarSettings";

/** A file waiting in the message box to be sent. */
export interface DraftFile extends NewAttachment {
  /** Tells drafts apart, for React and for removing one. */
  key: string;
  /** A preview address for a picture; null for other files. */
  preview: string | null;
}

/** How many draft files have been made, for their keys. */
let drafted = 0;

/**
 * Reads files pasted, dropped or picked into drafts, leaving out ones that can't be attached.
 * @param files The files.
 * @param already How many are in the box already.
 * @returns The drafts, and what was left out and why.
 */
export async function readDraftFiles(files: readonly File[], already: number): Promise<{ drafts: DraftFile[]; problems: string[] }> {
  const drafts: DraftFile[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const name = file.name || (file.type.startsWith("image/") ? `Pasted picture.${file.type.split("/")[1] ?? "png"}` : "file");
    const mediaType = mediaTypeOf(name, file.type);
    const problem = attachmentProblem(name, mediaType, file.size);
    if (problem) {
      problems.push(problem);
      continue;
    }
    if (already + drafts.length >= MAX_ATTACHMENTS) {
      problems.push(`Attach up to ${MAX_ATTACHMENTS} files to one message.`);
      break;
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const preview = attachmentKind(name, mediaType) === "image" ? URL.createObjectURL(file) : null;
    drafts.push({ key: `draft-${++drafted}`, name, mediaType, data, preview });
  }
  return { drafts, problems };
}

/**
 * Lets go of the previews of drafts that are leaving the box.
 * @param drafts The drafts.
 */
export function forget(drafts: readonly DraftFile[]): void {
  for (const draft of drafts) {
    if (draft.preview) {
      URL.revokeObjectURL(draft.preview);
    }
  }
}

/**
 * The files waiting in the message box, each with a remove button.
 * @param props.files The drafts.
 * @param props.onRemove Takes one out.
 */
export function DraftChips({ files, onRemove }: { files: DraftFile[]; onRemove: (key: string) => void }) {
  if (files.length === 0) {
    return null;
  }
  return (
    <ul className="ryanbot-chips">
      {files.map((file) => (
        <li key={file.key} className="ryanbot-chip" title={`${file.name} · ${formatBytes(file.data.byteLength)}`}>
          {file.preview ? <img src={file.preview} alt="" /> : <span className="ryanbot-chip-icon">{fileIcon(file.name, file.mediaType)}</span>}
          <span className="ryanbot-chip-name">{file.name}</span>
          <button type="button" className="ryanbot-chip-remove" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file.key)}>
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The files sent with one of your messages: pictures as thumbnails, other files as a name. Clicking one opens it
 * in the Mac's app for it.
 * @param props.attachments The files.
 * @param props.onError Shows a problem.
 */
export function SentAttachments({ attachments, onError }: { attachments: AssistantAttachment[]; onError: (message: string | null) => void }) {
  if (attachments.length === 0) {
    return null;
  }
  return (
    <div className="ryanbot-sent-files">
      {attachments.map((attachment) => (
        <button
          key={attachment.file}
          type="button"
          className={attachment.kind === "image" ? "ryanbot-sent-picture" : "ryanbot-sent-file"}
          title={`Open ${attachment.name}`}
          onClick={() => {
            onError(null);
            window.timeCenter.openAssistantAttachment(attachment.file).catch((caught: unknown) => onError(readableError(caught)));
          }}
        >
          {attachment.kind === "image" ? (
            <Thumbnail attachment={attachment} />
          ) : (
            <>
              <span className="ryanbot-chip-icon">{fileIcon(attachment.name, attachment.mediaType)}</span>
              <span className="ryanbot-chip-name">{attachment.name}</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}

/**
 * A sent picture, read from the attachments folder.
 * @param props.attachment The picture.
 */
function Thumbnail({ attachment }: { attachment: AssistantAttachment }) {
  const [url, setUrl] = useState<string | null>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    window.timeCenter
      .getAssistantAttachment(attachment.file)
      .then((data) => {
        if (live) {
          made = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: attachment.mediaType }));
          setUrl(made);
        }
      })
      .catch(() => setGone(true));
    return () => {
      live = false;
      if (made) {
        URL.revokeObjectURL(made);
      }
    };
  }, [attachment.file, attachment.mediaType]);

  if (gone) {
    return <span className="ryanbot-chip-name">{attachment.name} (gone)</span>;
  }
  return url ? <img src={url} alt={attachment.name} /> : <span className="ryanbot-thumb-wait" aria-label={attachment.name} />;
}

/**
 * A small symbol for a file that isn't a picture.
 * @param name Its name.
 * @param mediaType Its type.
 * @returns The symbol.
 */
function fileIcon(name: string, mediaType: string): string {
  return attachmentKind(name, mediaType) === "pdf" ? "📄" : "📝";
}
