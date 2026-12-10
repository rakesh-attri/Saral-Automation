# Clean-room note

SaralAutomation is an independent, clean-room build. We replicate general behaviour and workflow
of Salesforce test automation, never another vendor's code, file formats, documentation text,
icons, screenshots or names.

In particular we do not use the product names or feature terms of Provar (including ProvarX,
ProvarDX, NitroX and Quality Hub). The full list of terms we do not use is `scripts/denylist.txt`;
`pnpm brand:check` enforces it outside this folder. Our own terms are in
[../GLOSSARY.md](../GLOSSARY.md).

We do not decompile or inspect any third-party jar.
