# Real-Africa

---

## ⚙️ Tech Stack

### Frontend
- **React + Vite**

### Styling
- **Inline CSS**
- **Tailwind CSS**
- **Styled-Components**

### Build Tool
- **Vite**

### Language
- **JavaScript (ES6+)**

---







# Writer article publishing

Approved contributors can draft an article at `/writer-portal/articles/:submissionId`.
The writer's manuscript stays private while they write, submit, and revise it.
`/admin/writers/articles/:manuscriptId` is the editor's review page. The
`review_writer_article` database function copies the approved version into
`published_articles` and updates the assignment to Published in one transaction.
The public article list and detail route read that table alongside legacy
articles bundled with the site.

The `notify-editor` Supabase Edge Function sends a transactional review email
after submission. Configure `RESEND_API_KEY`, `EDITOR_REVIEW_FROM`, and
`EDITOR_REVIEW_EMAIL` as Supabase Edge Function secrets. The sender must be a
verified domain in Resend. Email delivery failure leaves the submitted
manuscript visible in the editorial desk and tells the writer that the email
could not be sent.

