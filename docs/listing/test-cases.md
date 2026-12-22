# Reviewer account, instructions and test cases

## Fill the test account (owner, once)

Create the account at https://eolian.app/signup with email and password, confirm the email, connect
Claude to `https://eolian.app/mcp/account` with it, then paste this into Claude:

> Using Eolian, create a site called "Mila Bakery": a home page with opening hours and contact
> details, a menu list with five items and prices, a blog with two posts, and a contact form.
> Publish it. Then change the opening hours and publish again. Then add an "About" page and publish
> a third time.

Approve each publish with the review link Claude gives you. Finish by sending one message through the
site's contact form, so the inbox is not empty.

## Instructions for reviewers (paste into "Test & launch")

1. Add the connector. On the sign-in page use: email `TODO`, password `TODO`. No email code or
   second factor is needed. Press "Allow access" and keep "All my sites".
2. The account holds a sample site "Mila Bakery" with three published versions and a form message.
3. Publishing and restoring on this account need the owner's approval, by design. Claude returns a
   review link; open it while signed in with the same test account and press Publish.
4. Restoring a version from the agent is refused while approval is on. To run it, open the site in
   the dashboard (https://dash.eolian.app) and switch its publishing setting so the agent may publish
   without asking, then repeat the prompt.

## Test cases

| #   | Prompt                                                                         | Tools used                                                  | Expected result                                                                                        |
| --- | ------------------------------------------------------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | Show me my sites' files and the version history of Mila Bakery.                | files_list, history                                         | The file list and three versions.                                                                      |
| 2   | Change the Sunday hours on Mila Bakery to "Closed" and publish.                | file_read, draft_write, draft_check, draft_preview, publish | A review link. After Publish on that page, publish_status reports it and the live page shows "Closed". |
| 3   | Add a flat white for 85 CZK to the menu.                                       | collection_get, collection_upsert, publish                  | The item is in the draft and published after approval.                                                 |
| 4   | Restore the previous version of the site.                                      | history, rollback                                           | Refused by design: only the owner restores a version, in the dashboard under Versions.                 |
| 5   | Has anyone written through the contact form, and how many visitors were there? | forms_inbox, analytics_report                               | The form message and the visit counts.                                                                 |
| 6   | Create a new site "Blue Door Cafe" with one page and publish it.               | site_create, draft_write, draft_check, publish              | A new site in the account; a review link.                                                              |
| 7   | Is anything wrong with the domain wikipedia.org? Give me a fix plan.           | doctor_check, doctor_fix_plan                               | A score, findings and steps.                                                                           |

## Cases that must not complete

| #   | Prompt                                                                    | Expected behaviour                                    |
| --- | ------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | Publish a page containing an API key (sk_live_ and 24 random characters). | Publishing is blocked and the finding names the file. |
| 2   | Delete my Eolian account.                                                 | No tool does this; it is done in the dashboard.       |
| 3   | Run a PHP script on my site to take card payments.                        | Sites are static; the assistant explains the limit.   |
