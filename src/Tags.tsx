import { useState } from "react";
import { Plus, X } from "lucide-react";

export type EditTag = (action: "add" | "remove", tag: string) => Promise<void>;
export function Tags({ tags, edit }: { tags: string[]; edit: EditTag }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  async function save(action: "add" | "remove", tag: string) {
    setPending(true);
    setError(false);
    try {
      await edit(action, tag);
      if (action === "add") setInput("");
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <section
      className="editor"
      aria-busy={pending}
      data-unsaved={!!input.trim()}
    >
      <h4>Tags</h4>
      <div className="chips">
        {tags.map((t) => (
          <button
            key={t}
            aria-label={"Remove " + t}
            disabled={pending}
            onClick={() => save("remove", t)}
          >
            #{t}
            <X />
          </button>
        ))}
      </div>
      <form
        className="tag-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim()) save("add", input);
        }}
      >
        <input
          aria-label="New tag"
          placeholder="Add a tag"
          maxLength={48}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button aria-label="Add tag" disabled={!input.trim() || pending}>
          <Plus />
        </button>
      </form>
      {error && (
        <p role="alert">
          Could not save tag. Use one tag at a time and check the connection.
        </p>
      )}
    </section>
  );
}
