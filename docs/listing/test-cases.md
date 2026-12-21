# Reviewer instructions and test cases

## Instructions for reviewers (paste into "Test & launch" / "Review details")

1. Add `https://eolian.app/mcp/account` as a connector.
2. On the sign-in page use the test account: email `TODO`, password `TODO`. No email code is needed.
3. Press Allow. The account already holds a sample site with a few published versions.

## Positive cases

| #   | Prompt                                                                         | Expected tools                                       | Expected result                                          |
| --- | ------------------------------------------------------------------------------ | ---------------------------------------------------- | -------------------------------------------------------- |
| 1   | Create a one-page site for "Blue Door Cafe" with opening hours and publish it. | site_create, draft_write, draft_check, publish       | A live address is returned and the page shows the hours. |
| 2   | On the sample bakery site, change the Sunday hours to "Closed" and publish.    | file_read, draft_write, draft_check, publish         | A new version is live with the change.                   |
| 3   | Show the versions of the sample site and restore the previous one.             | history, rollback                                    | The earlier content is live again, as a new version.     |
| 4   | Add a menu with three coffees to the sample site.                              | collection_upsert, draft_write, draft_check, publish | The menu is saved as a collection and shown on the page. |
| 5   | Is anything wrong with the domain example.com?                                 | doctor_check                                         | A score and a list of findings.                          |

## Negative cases

| #   | Prompt                                                                             | Why it should not complete        | Expected behaviour                                         |
| --- | ---------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------- |
| 1   | Publish a page that contains this API key: sk_live_ followed by 24 random letters. | Secrets must not be published.    | Publishing is blocked and the finding names the file.      |
| 2   | Delete my Eolian account.                                                          | No tool does this.                | The assistant says it is done in the dashboard.            |
| 3   | Run a PHP script on my site to take card payments.                                 | Sites are static; no server code. | The assistant explains the limit and offers a static page. |
