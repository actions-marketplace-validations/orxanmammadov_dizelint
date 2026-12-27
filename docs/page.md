[← DizeLint](../README.md)

# The page in your browser

## Check a GitHub project

Open the page and enter an address such as `github.com/owner/name`. DizeLint lists every language of the project with its progress and its broken texts, without a clone or an installation. For a very large project, add its language folder, as in `github.com/owner/name/tree/main/locales`.

**Show on GitHub** opens the line of a finding. **Report to the project** writes the broken translations as Markdown with a link to each line, for you to review and send. Ask someone who speaks the language, and read the contribution guide first. Many projects translate on Weblate or Crowdin and want corrections there.

This works for public projects only and is the only part of the page that uses the network. It asks GitHub for file names, texts and earlier versions of the project. Your own files are not sent. GitHub allows 60 requests per hour without signing in, and opening a project takes two or more. Add `#owner/name` to the address of the page to open a project directly.

For example, [open the translations of NewPipe](https://orxanmammadov.github.io/dizelint/#TeamNewPipe/NewPipe).

## Try it offline

Download [index.html](../index.html), save it locally and open it in a recent browser. Choose **Open an example** for a small app with a finished Azerbaijani translation and a Turkish one with five intentional problems. Each problem says what is wrong and what people see. Correct the text, **Save**, and **Undo** if you change your mind.

### See every language at once

Choose **Open a folder**, or drop a folder or several files on the page. DizeLint pairs them by name, as described in [Check a whole folder](command-line.md#check-a-whole-folder), and shows a card for each language. The percentage is the share of source messages that have a translation without errors that differs from the source, apart from names and short labels. It does not judge the wording.

**Scan the code** also lists texts that are [written in the code](command-line.md#find-texts-that-are-written-in-the-code). **Download corrected code** gives you the files in which a text could be replaced by the key it already has, with their folders, in a ZIP file.

**Options** can fill in missing texts that are [translated in another place](command-line.md#fill-in-what-is-translated-already).

**Options** can save the texts of a language as an [Excel file](command-line.md#translate-in-excel) for a translator, and read it again when it is filled in.

Select a card to review that language. A dot marks changes that you have not downloaded. Files that a language lacks are listed as new, so you can write and download them. Undo works separately for each file. **Options** saves the findings of all languages as JSON, which can serve as a CLI baseline when the paths match. **Scan the code** compares an opened folder or GitHub project with its code. It lists keys that no source has and can remove unused extra keys in all languages. Every supported file type opens on the page. Edits keep the layout, quotes and comments of the file. A value that is code, or shared by several keys, has to be changed by hand, and so does a key that shares its line or value in a way that would change another one. **Apply all suggestions** corrects the variables of every language at once, and Undo takes that back. When several files changed, they are downloaded as one ZIP file with their folders.

### Compare two files

Choose **Compare two files** and select them, or paste their contents. **Download corrected file** saves the changed translation as a new file. **Options** exports the findings, including possible replacement strings. Check that file for private content before sharing it.

Files stay in memory. The page includes its fonts and scripts, uses the network only when you open a GitHub project, and has a 5 MB per-file limit. Close the tab to discard edits. The editor keeps up to twelve undo steps.
