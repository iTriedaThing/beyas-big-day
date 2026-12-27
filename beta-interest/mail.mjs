const inbox = 'beta@ourbigdayplanner.com';

// No submitted answers, names, links or untrusted HTML in either message.
export function betaMessage(internal, email) {
  const subject = internal ? 'A beta request is ready for review' : 'We got your beta request!';
  const paragraphs = internal ? [
    'A couple has requested beta access. Open the private review list to read their application.',
    'No invitation has been sent. Use the existing invitation process only after review.'
  ] : [
    'Thanks for telling us a little about you two! We love hearing about the small things that make a day feel like yours.',
    'We read every request ourselves and invite a few couples at a time. If a spot opens up for you, we’ll send a separate invitation.',
    'Questions about the beta? Just reply. We’d love to hear from you.',
    'The Our Big Day team',
    'This request didn’t create an account. If you didn’t send it or would like us to delete it, please reply to let us know.'
  ];
  const heading = internal ? 'Ready for review' : 'Thanks, you two!';
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#f5f1f6;color:#382842">
    <div style="max-width:520px;margin:auto;padding:32px 20px;font:16px/1.6 Arial,sans-serif">
      <div style="font:22px Georgia,serif;color:#472f5b;text-align:center;padding-bottom:22px">Our Big Day</div>
      <div style="background:#fffefa;padding:28px;border-radius:16px">
        <h1 style="margin:0 0 20px;font:32px Georgia,serif;color:#472f5b">${heading}</h1>
        ${paragraphs.map((line,i)=>`<p style="margin:16px 0 0;${i===4?'font-size:14px;color:#605566':''}">${line}</p>`).join('')}
      </div>
    </div></body></html>`;
  return {
    from:internal ? 'Our Big Day Requests <requests@ourbigdayplanner.com>' : 'Our Big Day <'+inbox+'>',
    to:[internal ? inbox : email], reply_to:inbox, subject, text:paragraphs.join('\n\n'), html
  };
}
