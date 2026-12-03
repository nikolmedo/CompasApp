# Credits and licenses

Compas is MIT licensed (see [LICENSE](LICENSE)). Its synthesized sounds are original. The recorded instruments and drum hits come from the libraries below and are bundled, converted to mono Ogg Vorbis, trimmed, retuned and looped by `scripts/samples/build.py`.

| Library | By | License | Source | Used for |
| --- | --- | --- | --- | --- |
| Versilian Community Sample Library (VCSL) | Versilian Studios LLC | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | https://github.com/sgossner/VCSL | Grand Piano (Steinway B), Harpsichord, Vibraphone, Marimba, Glockenspiel, Kalimba, Concert Harp, Tenor Sax, and the recorded drum and percussion hits |
| VS Chamber Orchestra: Community Edition (VSCO 2 CE) | Versilian Studios; recorded by Sam Gossner and Simon Dalzell, sample cutting by Elan Hickler (Soundemote) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | https://github.com/sgossner/VSCO-2-CE | String Section, Pizzicato Strings, Upright Bass, Flute, Clarinet, Trumpet, French Horn |

CC0 places these recordings in the public domain: no attribution is required. We credit the authors anyway, because the app sounds better thanks to them.

## Code

| Component | By | License | Source | Used for |
| --- | --- | --- | --- | --- |
| VST 3 SDK (`base`, `pluginterfaces`, `public.sdk`), v3.8.1 | Steinberg Media Technologies GmbH | [MIT](native/vst3sdk/pluginterfaces/LICENSE.txt) | https://github.com/steinbergmedia/vst3sdk | The plugin host helper (`native/`), which loads VST3 instruments. Its license ships next to the helper as `vst-host/VST3-SDK-LICENSE.txt`. The SDK's mda sample instruments are built only for the smoke test and are not shipped |

## Adding a library

Only CC0 or public-domain recordings, or CC-BY with its attribution added here in the same change. See "Recorded sounds" in [AGENTS.md](AGENTS.md).
