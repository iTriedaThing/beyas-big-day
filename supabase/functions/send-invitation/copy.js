// Keep the baseline wording together. A variant can spread this result and override a single field.
export function invitationCopy({wedding, sender, expires}) {
  const common = {
    htmlPrompt: 'Click the button below to get started.',
    textPrompt: 'Follow the link below to get started.',
    expiry: 'This invitation expires ' + expires + '.',
    footer: 'If you weren’t expecting this invitation, you can ignore this email.',
  };
  if (!wedding) {
    return {
      ...common,
      subject: 'Your invitation to start a wedding planner on Our Big Day',
      title: 'A place to plan your wedding together',
      intro: 'You’re invited to try Our Big Day. Create a private space for your wedding and invite your partner when you’re ready.',
      action: 'Start planning your Big Day.',
    };
  }
  const inviter = sender || 'Our Big Day';
  return {
    ...common,
    subject: inviter + ' invited you to help plan ' + wedding,
    title: 'Help plan ' + wedding,
    intro: inviter + ' invited you to join their private wedding planner on Our Big Day.',
    action: sender ? 'Join ' + sender + '’s Big Day' : 'Join the Big Day',
  };
}
