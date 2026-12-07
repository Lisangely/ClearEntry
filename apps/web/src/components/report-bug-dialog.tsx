import { useState } from "react";
import { Bug } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/toast-provider";
import { createBugReport } from "@/services/bug-reports";
import { cn } from "@/lib/utils";

interface ReportBugDialogProps {
  buildId?: string | null;
  triggerClassName?: string;
}

export function ReportBugDialog({
  buildId,
  triggerClassName,
}: ReportBugDialogProps) {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    try {
      await createBugReport({
        title,
        description,
        reporterEmail: email || null,
        pageUrl: window.location.href,
        userAgent: navigator.userAgent,
        appBuildId: buildId ?? null,
      });
      pushToast({
        tone: "success",
        title: "Bug report submitted",
        description: "Thanks — an admin can review it in Settings.",
      });
      setTitle("");
      setDescription("");
      setEmail("");
      setOpen(false);
    } catch (error) {
      pushToast({
        tone: "error",
        title: "Could not submit report",
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn(triggerClassName)}
        onClick={() => setOpen(true)}
      >
        <Bug className="size-3.5" aria-hidden="true" />
        Report a Bug
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Report a Bug</DialogTitle>
              <DialogDescription>
                Describe what went wrong. Do not include passwords, API keys, or
                confidential customer documents.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-2">
              <Label htmlFor="bug-title">Title</Label>
              <Input
                id="bug-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Short summary"
                required
                minLength={3}
                maxLength={120}
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="bug-description">What happened?</Label>
              <textarea
                id="bug-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                required
                minLength={10}
                maxLength={4000}
                rows={5}
                className="min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                placeholder="Steps to reproduce, expected vs actual. No secrets or customer docs."
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="bug-email">Email (optional)</Label>
              <Input
                id="bug-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="tester@example.com"
                maxLength={200}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Sending…" : "Submit report"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
