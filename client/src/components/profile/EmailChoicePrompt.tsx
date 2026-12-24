import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppStore } from '@/lib/store';
import { apiRequest } from '@/lib/queryClient';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';

const profileKey = ['/api/user/profile'];
export function EmailChoicePrompt() {
  const { currentUser } = useAppStore();
  const cache = useQueryClient();
  const {data} = useQuery<{id:number;showEmailChoice:boolean}>({
    queryKey: profileKey, enabled: !!currentUser?.onboardingComplete,
  });
  const [visible, setVisible] = useState<number>();
  const [closed, setClosed] = useState<number>();
  const id = currentUser?.id;
  const eligible = !!id && currentUser?.onboardingComplete && data?.id === id && data.showEmailChoice && closed !== id;
  useEffect(() => {
    if (!eligible) return;
    // Give existing onboarding, badge and profile dialogs priority.
    const timer = window.setInterval(() => {
      if (document.hidden || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      window.clearInterval(timer);
      setVisible(id);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [eligible, id]);
  const save = useMutation({
    mutationFn: (enabled:boolean) => apiRequest('POST','/api/user/email-choice',{enabled}),
    onSuccess: () => {
      setClosed(id);
      cache.invalidateQueries({queryKey:profileKey});
    },
  });
  if (!eligible || visible !== id) return null;
  return <EmailChoiceDialog busy={save.isPending} error={save.isError} choose={enabled => {
    if (!save.isPending) save.mutate(enabled);
  }} dismiss={() => setClosed(id)} />;
}

export function EmailChoiceDialog({busy,error,choose,dismiss}:{busy:boolean;error:boolean;choose:(value:boolean)=>void;dismiss:()=>void}) {
  return <Dialog open onOpenChange={open => { if (!open && !busy) dismiss(); }}>
    <DialogContent className="w-[calc(100%-2rem)] max-w-sm max-h-[85dvh] overflow-y-auto rounded-2xl border-zinc-700 bg-zinc-950 text-white sm:rounded-2xl">
      <div className="flex items-center gap-3 text-xs font-semibold uppercase tracking-widest text-red-400">
        <Mail aria-hidden className="h-5 w-5" /> Collector emails
      </div>
      <DialogTitle className="text-2xl leading-tight">Want updates from the Vault?</DialogTitle>
      <DialogDescription className="text-sm leading-relaxed text-zinc-300">
        Get new card releases, collecting tips, feature announcements and special offers by email. You can change your mind anytime in Profile Settings or unsubscribe from any update.
      </DialogDescription>
      <div className="grid gap-2">
        <button disabled={busy} onClick={() => choose(true)} className="min-h-11 rounded-lg bg-red-600 px-3 py-2 font-semibold text-white hover:bg-red-500">Yes, email me updates</button>
        <button disabled={busy} onClick={() => choose(false)} className="min-h-11 rounded-lg border border-zinc-700 px-3 py-2 font-medium text-zinc-200 hover:bg-zinc-800">No thanks, keep emails off</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-300">Couldn’t save your choice. Please try again.</p>}
      <p className="text-xs leading-relaxed text-zinc-400">You’ll still receive receipts, password resets and security notices either way.</p>
    </DialogContent>
  </Dialog>;
}
