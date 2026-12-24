# Brand (draft)

A working name and draft words. Nothing here is accepted yet: the name, the mark and the colours may change before the
repository has a first release. The source of the words is [brand/brand.yaml](../brand/brand.yaml).

- Name: extension-store (working name).
- Tagline: Updates your extension can trust.
- Audience: developers who ship browser extensions outside the vendors' stores.
- Mission: give a self-hosted extension safe updates without a vendor's store.
- Vision: no installed extension ever runs a package its publisher did not release for it.
- Voice: plain and exact; say what is not covered as clearly as what is.
- Mark and colours (draft):

The logo is a generated letter mark: the letters ES on a magenta hexagon, and the letter E alone at small sizes.
Nobody drew it: [brandforge](https://github.com/evocaslab/brandforge) makes it, the wordmark, the icons and the colour
tokens in [`brand/generated/`](../brand/generated/) from the `mark:` line of
[`brand/brand.yaml`](../brand/brand.yaml). After a change there, run `brandforge build .` and commit what it wrote.
This needs a brandforge that knows `mark:` (0.4.0 or a build from its main branch).
