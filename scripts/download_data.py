#!/usr/bin/env python3
"""Download small parts of public datasets for replay. Standard library only.

    python scripts/download_data.py              # list datasets and licenses
    python scripts/download_data.py ecg emg      # download two of them
    python scripts/download_data.py all

Files go to data/, which git ignores. Never commit raw data. If you publish
results made with a dataset, cite it as its page asks.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import http.client
import re
import shutil
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SITE = "https://physionet.org"
CONNECTIONS = 16
PIECE = 256 * 1024
DATA = Path(__file__).resolve().parent.parent / "data"
ODC_BY = "Open Data Commons Attribution License v1.0"
CC_BY = "Creative Commons Attribution 4.0 International Public License"

DATASETS = {
    "ecg": {
        "title": "MIT-BIH Arrhythmia Database", "slug": "mitdb/1.0.0", "license": ODC_BY, "size": "8 MB",
        "files": [f"{r}.{e}" for r in (100, 105, 119) for e in ("hea", "dat", "atr")],
        "note": "360 Hz, beat annotations. 100 is clean, 105 is noisy, 119 has ectopic beats.",
        "try": "exgsim replay data/ecg/100 --channel MLII --mode ecg",
    },
    "emg": {
        "title": "GRABMyo, forearm and wrist surface EMG", "slug": "grabmyo/1.1.0", "license": CC_BY, "size": "24 MB",
        "files": ["MotionSequence.txt"] + [
            f"Session1/session1_participant{p}/session1_participant{p}_gesture{g}_trial{t}.{e}"
            for p in range(1, 7) for g in (16, 17) for t in (1, 2, 3) for e in ("hea", "dat")],
        "note": "2048 Hz, 5 s per file, 6 people. Gesture 16 is hand close (a clench), 17 is rest.",
        "try": "exgsim replay data/emg/session1_participant1_gesture16_trial1 --channel F1 --mode emg --resample 1000",
    },
    "eog": {
        "title": "Sleep-EDF Database Expanded", "slug": "sleep-edfx/1.0.0", "license": ODC_BY, "size": "46 MB",
        "files": ["sleep-cassette/SC4001E0-PSG.edf"],
        "note": "100 Hz horizontal EOG, 22 h from one person, awake at first. Blinks and saccades are NOT labelled.",
        "try": 'exgsim replay data/eog/SC4001E0-PSG.edf --channel "EOG horizontal" --mode eog',
    },
    "eeg": {
        "title": "EEG Motor Movement/Imagery Dataset", "slug": "eegmmidb/1.0.0", "license": ODC_BY, "size": "30 MB",
        "files": [f"S{s:03d}/S{s:03d}R0{r}.edf" for s in range(1, 13) for r in (1, 2)],
        "note": "160 Hz, 1 min per file, 12 people. R01 is eyes open, R02 is eyes closed.",
        "try": "exgsim replay data/eeg/S001R02.edf --channel Oz.. --mode eeg",
    },
}

# From each dataset's own SHA256SUMS.txt.
SHA256 = {
    "ecg/100.hea": "60ebc904c7bf3e04d142638d3fd5c903e8dc9f10f1ea3264e07926aa089ee75e",
    "ecg/100.dat": "b2ea3c250e56e48f4b7b90697832b8ecd1afa1e0bb31f2dcfea4ed6e1075a639",
    "ecg/100.atr": "8d8a5349fb16638ebbf649f1779d12e96d91b736b2aafe59db43719ae583d471",
    "ecg/105.hea": "9a024eebf8e9baf630308815e689d7e3eab471ab0069db6aded127c396418d48",
    "ecg/105.dat": "fcd0153dfea69c749194bb73de7db124588857cfa2f6aecb72754894c8afde02",
    "ecg/105.atr": "278d534c1ad952a6d41db963b6b2b00be070d8dd5fa66545caa5c18edcc36497",
    "ecg/119.hea": "658f01382d7280a06e2f4c06363569d477394a6898c69ee788bb383f6092df63",
    "ecg/119.dat": "02a286a28e69b441568add915f16a2856b22bab893bf8729ee9654411ed3a5aa",
    "ecg/119.atr": "fd919c8ea20eed4a22fb37984977f30ce48d382eefd2d90934bf947a88e0fd7b",
    "emg/MotionSequence.txt": "10e2919838e85e4837fd63ec096deae1a7353ecf53ac033093d64b551018067e",
    "emg/session1_participant1_gesture16_trial1.hea": "414b699ae5858e89b636260ab022016cb89010504301d74850575daab53e5ec2",
    "emg/session1_participant1_gesture16_trial1.dat": "cb419b513c756966bc803c729ca68743f3188571d9efda8cfe00a86b92149861",
    "emg/session1_participant1_gesture16_trial2.hea": "0ea02187b5d7390b6de5517466b726919f1d797102d4ab9d6937f66444d97167",
    "emg/session1_participant1_gesture16_trial2.dat": "0f3f6fcbe9dbe2adafad14a50b449dd204864a9b121b804e472eb9558e6ea128",
    "emg/session1_participant1_gesture16_trial3.hea": "2ceb7a370b5c1ee24ff504c0ece650feaf1e4ba1d2ebca64ebf86253a3a31ef4",
    "emg/session1_participant1_gesture16_trial3.dat": "536543eba8e660507543dd23cdb01fc990d7983ebb9624f335911d24729b420f",
    "emg/session1_participant1_gesture17_trial1.hea": "aed261955a348275e791a8a24bbbdb272f5aa7936615e6fe938912ef75a935bf",
    "emg/session1_participant1_gesture17_trial1.dat": "6f954b66c34c1d5b0de348879bb05c79f49c5e2e91d0f6e7e3e7624811353a93",
    "emg/session1_participant1_gesture17_trial2.hea": "e0fa68e81523ee20b89b15fc4d2e726419e80fcca955187cd199585b3232995b",
    "emg/session1_participant1_gesture17_trial2.dat": "19aab5f4ab44a78349f02113e9f8d850aa23014aceebcb616ff142f11fcb1dbb",
    "emg/session1_participant1_gesture17_trial3.hea": "79ff6a516f6c05aad68c685ac40cb8b274f73f6c3a257300b91b58702fadaf11",
    "emg/session1_participant1_gesture17_trial3.dat": "e3debd3d33a535eece6e539601991647e64794a35bc3f65250aafd482a5b6a1f",
    "emg/session1_participant2_gesture16_trial1.hea": "b10d87700fbe47f04e8c0f46e2195ee175863ad1632dbf30e4f93f68a2bb7afb",
    "emg/session1_participant2_gesture16_trial1.dat": "0b0486aace25c7454a2427720e51eb8b3364bf44c300767eb59e40749d7f1ec4",
    "emg/session1_participant2_gesture16_trial2.hea": "3dc549f269c6c2e2056d74dc745ebddc0ad6eb7aaf3f508a8061c8432ed9f3c1",
    "emg/session1_participant2_gesture16_trial2.dat": "0031937023b0f89e2cd665433abf9347b80923be0902a28339ba0a47107d8bc1",
    "emg/session1_participant2_gesture16_trial3.hea": "5f2e40072d89e1ec86e9369da645efb3d4405e5a11148984e6b1406f3be5f13a",
    "emg/session1_participant2_gesture16_trial3.dat": "b4c69d3088ac3133521211fbb2525bfa3df3997efe2cbdcdc0cc086a8fb3d01e",
    "emg/session1_participant2_gesture17_trial1.hea": "f9802b69a9471b5b8d6ae314dc5784054ee79be2676605928ebf70d944114043",
    "emg/session1_participant2_gesture17_trial1.dat": "1374f6a492d913415060671fc6d8e429102f5060639f4289b03ea2d369ecaec9",
    "emg/session1_participant2_gesture17_trial2.hea": "332b24b58a09e6fe161b9c0d135dae4060c8f50f157789ec1536c523fd880746",
    "emg/session1_participant2_gesture17_trial2.dat": "7eda80110c977e07a721bbdc83ab2b194d3a248f111b2e3ef19a65b3487d2c70",
    "emg/session1_participant2_gesture17_trial3.hea": "d6fa358e21e84b71dc9858642b774e76bfc3319a5813de35a0de90013de7ced2",
    "emg/session1_participant2_gesture17_trial3.dat": "9fe0e7bbaa8c9139b36415bb6cb0de8d5f3cde9bdef825d7c6e910cb1be7c6e1",
    "emg/session1_participant3_gesture16_trial1.hea": "c39fb8767fef8d8f7ca293391c98b0c31766404dbe7a4a860ad030a253bca292",
    "emg/session1_participant3_gesture16_trial1.dat": "07746875c5ae13f67d984ec9ff5c5f8a7dca0b6612c27960a0b29d1eb741aace",
    "emg/session1_participant3_gesture16_trial2.hea": "ffb5e364b7c769debb6d49a8e087bd7392ff1e51adee8f3399642000a63ad80b",
    "emg/session1_participant3_gesture16_trial2.dat": "637dfe873a0b5b78e9a4911ec019451706fc95b26c9745e46f362550068cd601",
    "emg/session1_participant3_gesture16_trial3.hea": "f0e2161ee22210dba75184691395c0f3134a1ba8710c4993b9d916516ed98e31",
    "emg/session1_participant3_gesture16_trial3.dat": "10617f0536edb59dac6f84b928ec5a7b2c0eb8b04dc8202c66460d6606021e44",
    "emg/session1_participant3_gesture17_trial1.hea": "f077742120121801fe131f90a7f5a11296f4fffbfdf12efc6f1b9712e502d34c",
    "emg/session1_participant3_gesture17_trial1.dat": "3d2d589d4877827c2cacb45b28e9f051c4303cb55d421b99028c5f92a07f8fad",
    "emg/session1_participant3_gesture17_trial2.hea": "cef455118c3688d1d3b38316b8db05fe8dfdebe92da761fbb2570c2ed840ae3d",
    "emg/session1_participant3_gesture17_trial2.dat": "961913cc483566dc2af99d61e1dfa814898b1d1948a0ea24925bd20c3809c26f",
    "emg/session1_participant3_gesture17_trial3.hea": "67367d57de9f03d1088dbb1b29abafa0ca57ca8844791701b7f24f3ace44da28",
    "emg/session1_participant3_gesture17_trial3.dat": "109ab65af54015cae6ac29c41b6316f0af82d06c3f0111a04c95022852f50aa6",
    "emg/session1_participant4_gesture16_trial1.hea": "d94e4b5f3567b5079a8212274a299493623fa0123e2e4ed1a157da3c72ba9110",
    "emg/session1_participant4_gesture16_trial1.dat": "3f09ef66633fdf6e2286610f79945d5b9dd3a61270835bb1ab16f4b358f0f420",
    "emg/session1_participant4_gesture16_trial2.hea": "e1c95ef22a45540683c93cf3ec808f0d15d1dc899064958c2df278513e81f52e",
    "emg/session1_participant4_gesture16_trial2.dat": "5094473a6c7fb2d04a58c404713b6cf97c4bd8b1603d80606ceb9ee3d250fe7e",
    "emg/session1_participant4_gesture16_trial3.hea": "6c3e6af0ad39567d68695b06d89c6e64c74535b2faa4ed40790fcf449d907aa9",
    "emg/session1_participant4_gesture16_trial3.dat": "f3523d2a4c7214938632acf0e1d99840d9153a979be299f16a3162e913817562",
    "emg/session1_participant4_gesture17_trial1.hea": "1823171708171d0ea0de2bf5f2891a54a6553846e8119357450a99681b44aa9c",
    "emg/session1_participant4_gesture17_trial1.dat": "e1463aad10e45f0ed97c5c23643d2028f2417af2dfde07660a48918f7629bf10",
    "emg/session1_participant4_gesture17_trial2.hea": "9c49ba77b459053c4e12fb637752941d1afd0a5b1ed00ed6dbf68d8ba2c47600",
    "emg/session1_participant4_gesture17_trial2.dat": "eb6434592bf94d7bf285daaba7a8260f0ed8c734937b52d317cd0db0db45c976",
    "emg/session1_participant4_gesture17_trial3.hea": "243ac844ffb99dca51c23c3e1465060cdf944b9a6db667fd487f2cf5fb0e2874",
    "emg/session1_participant4_gesture17_trial3.dat": "be94a698ce656b85a24555f3e75854d52855b3ec8af084e8cd9ad30886f6690f",
    "emg/session1_participant5_gesture16_trial1.hea": "65540d04bd4d66a90379faa6a81d59bca990e0cc1621774e1245515939d5d679",
    "emg/session1_participant5_gesture16_trial1.dat": "2735e182fe5c55ddfdb0e8c6ecd656ed328083f008a1531784ddc001f3de9393",
    "emg/session1_participant5_gesture16_trial2.hea": "bbbe04f6ec354c3ae39918c55d00d8f3f1ba7c6721ed100b3c43549c5c188f6c",
    "emg/session1_participant5_gesture16_trial2.dat": "95912afc08dcc637f7d86946f534bbad1ef9bbd58803bd0a29d4ceb5dbf255a7",
    "emg/session1_participant5_gesture16_trial3.hea": "5862162fa2aa14b59a4e50502edaf7751411f63f702e0acc042499774c1de524",
    "emg/session1_participant5_gesture16_trial3.dat": "d38744fb66a2afffa5208bbe444ac4f988c30aef2cbca1802256de96c3fc97ee",
    "emg/session1_participant5_gesture17_trial1.hea": "b14c80232d604546e5ea4deade859808dc639c433b2292b8f96afbc95b985af6",
    "emg/session1_participant5_gesture17_trial1.dat": "ad88445ea3a62b80e496ab3bfc4e4112d449ba8e336eb93526ce5dce65c5a67c",
    "emg/session1_participant5_gesture17_trial2.hea": "99a85f48bc0d70e1548f9fa3c0e659ea5a339fb2450bfaa794bc58b17466a11c",
    "emg/session1_participant5_gesture17_trial2.dat": "827d620fa74605698dd58b59f450ef9703f299c9a8e92f8b846b59dabdae0741",
    "emg/session1_participant5_gesture17_trial3.hea": "1e409367cc78af1c56ad77789a081c6d6f093297798fcd877bcdeb395274e838",
    "emg/session1_participant5_gesture17_trial3.dat": "c04d8ac6d4f1e1d5bf067f5e576bd45e1edb17fbb2f0ec7e79ebd2e3a62a8528",
    "emg/session1_participant6_gesture16_trial1.hea": "f9272696f5217b02ff1d132329392d3c620f7fe4f4dbef18bb10cf2437438a04",
    "emg/session1_participant6_gesture16_trial1.dat": "bb8f8ecd0fcf42137938ba6ba6ce362794a5506f521a918eaa86bbea312e8ccc",
    "emg/session1_participant6_gesture16_trial2.hea": "c1c4d0ecc76d94fe7589d71295695c5c4239ca4c5c33da16be8daf01441428fa",
    "emg/session1_participant6_gesture16_trial2.dat": "0f2af16bdd846e77b31296fb5d0f54dda7efe6a1d57fee74e462b9251f738fa1",
    "emg/session1_participant6_gesture16_trial3.hea": "af5e6845b0f672d0aeefd673225373ce22b0544ff1db69acb13b530a4c76e277",
    "emg/session1_participant6_gesture16_trial3.dat": "67bf1aafeb63d9735f670cc1ff21cb670731b89b891e48fec75cf476a9ad1306",
    "emg/session1_participant6_gesture17_trial1.hea": "2b3c56f992d9e7513719762d06f90511ee2383087c8115702ee6b78336340e95",
    "emg/session1_participant6_gesture17_trial1.dat": "d5cb05bbeb131e136113277bd5b6b53cd33a724e2b5c0656f79ba653ff89bf22",
    "emg/session1_participant6_gesture17_trial2.hea": "ccbd2898ac7022ffa4223a357413ec8d160b1347add8e20e7ec7825f0e5354ab",
    "emg/session1_participant6_gesture17_trial2.dat": "4ae831f32359489e6252320b72d9aecfee1bd8ecac7a21a9bcce08fcf05130a7",
    "emg/session1_participant6_gesture17_trial3.hea": "4b3dbc58f3d6a822bd20ebe2bdcf8756e3f4021814ffe9c61599d3257ac62a8b",
    "emg/session1_participant6_gesture17_trial3.dat": "139b451ec688006f1bacc847efeae3bfe17ec287617f618edb6ab6f9ab6f8e1c",
    "eog/SC4001E0-PSG.edf": "2b40a18adf76af69a42d6db1f30f31d26b369f6d27ca0050ef30147ef892b131",
    "eeg/S001R01.edf": "4743b736131a7e147c150e8b37711029b6cda5e356c4b3e8261a03cdcaaf8b0c",
    "eeg/S001R02.edf": "31a95e0a880e6c3d89960d9d62c144f24cc4e9f5d7e93c7f864ef61cd49e847e",
    "eeg/S002R01.edf": "d542689b31c977838f20b1a2062865b98ecf10a7e9702f56f101000d47f2ec68",
    "eeg/S002R02.edf": "666a9299341ece77522df050b1ddd128179a540548d82642ba975a65b4f6d84e",
    "eeg/S003R01.edf": "2af68afa8d4f158a7ae7f3903b66f0947925880639b7a8b5b6bb13b0c6c50f96",
    "eeg/S003R02.edf": "41044fea497e05650c4b1f4009011b44a50a6cefd55d5afa9e1d1b7988afd6e5",
    "eeg/S004R01.edf": "23e9645f492488d2376ac3a606d177043efc6e5fb00281c2d6648e4b06a6ce62",
    "eeg/S004R02.edf": "32134f3ce7056fd6487855552636b8f93ea2d67631ef1da6f6474eda6040162f",
    "eeg/S005R01.edf": "f84f58d7d96bce1700af8b2c9e333d66e4b2183e34b3ed5634840fff37845af0",
    "eeg/S005R02.edf": "bdb498c613cd048a889899282e8f5491c23a76731f3c2be11800362b7bbcb836",
    "eeg/S006R01.edf": "bfe32b925fdd469c90ce6913f7409cf85e4492b40d36c77b83511592d6e4c647",
    "eeg/S006R02.edf": "f114ee8be3445ff48c78422d4cc7b6b68ab83d79f06cb47634b1710796aeda4f",
    "eeg/S007R01.edf": "2ca422c6076860f12bce174799c5d7e85cae46b7b09a8e8519681d0f82168b22",
    "eeg/S007R02.edf": "9afdeee151fbbcf9ab5ab3537f8f647f0303d97f506048cfdcc6a99d8da809a7",
    "eeg/S008R01.edf": "678e47541d9903c300ba7811554ad1f8bfbe2bff086407cb4ff489d2d0e507bc",
    "eeg/S008R02.edf": "dcd82e2a2477c52ca4a3dc784d9c04a55f935f2ed9ff10cfe0ec880d56c60edc",
    "eeg/S009R01.edf": "37f117b69060f2c784d74fe973d6af30b3b978f9c7c127324273f5741749bb2e",
    "eeg/S009R02.edf": "ca5a6f0a0fc6fe11696d5505c3db2b965136d85c4c0590f7c03af1b527b97242",
    "eeg/S010R01.edf": "0d694b503e5ea0f6088a790f09390efb1be2688ad92213f5e82fa2f343cd18c4",
    "eeg/S010R02.edf": "d44f5f6c774771bc2b6cdd6d29c7f558e11ad11e6198cf4603f473edd4b2074a",
    "eeg/S011R01.edf": "374dfa06c6df18e3bd324f4c8aefa462bacb6bf9dcbfe8d58ae6e84ed2bbc443",
    "eeg/S011R02.edf": "3d64573c6da6183ec5b8d230e38609d4d7f365a2aecbcc8a310c94d13c986f7e",
    "eeg/S012R01.edf": "ad02ce8943d45f07bcf6f69714a61005e570f3fd26f0e8e1bac38c7ad80fcc73",
    "eeg/S012R02.edf": "b4f7e8b1b083835899b7b6cbb58c582fd8290311135b3e0148c5b6ffee4f6b1a",
}


def get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "python-urllib"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def fetch_range(url: str, first: int, last: int, target: Path, attempts: int = 10) -> None:
    """Download bytes first..last of ``url`` into ``target``, with retries."""
    if target.exists():
        return
    headers = {"User-Agent": "python-urllib", "Range": f"bytes={first}-{last}"}
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as response:
                body = response.read()
            if response.status != 206 or len(body) != last - first + 1:
                raise OSError(f"incomplete answer from the server for {target.name}")
            part = target.with_name(target.name + ".tmp")
            part.write_bytes(body)
            part.replace(target)
            return
        except (OSError, http.client.HTTPException) as exc:
            if attempt == attempts or isinstance(exc, urllib.error.HTTPError) and exc.code < 500:
                raise
            time.sleep(min(attempt, 10))


def fetch_all(jobs: list[tuple[str, Path]]) -> None:
    """Download files in parallel pieces. Some links limit each connection, so
    many small requests are much faster. Finished pieces survive a restart."""

    def locate(job):
        request = urllib.request.Request(job[0], headers={"User-Agent": "python-urllib", "Range": "bytes=0-0"})
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.url, int(response.headers["Content-Range"].rsplit("/", 1)[1])

    with ThreadPoolExecutor(CONNECTIONS) as pool:
        pieces = {}
        for (url, target), (final_url, size) in zip(jobs, pool.map(locate, jobs)):
            folder = target.with_name(target.name + ".part")
            folder.mkdir(exist_ok=True)
            pieces[target] = [
                (folder / f"{first:012d}", pool.submit(fetch_range, final_url, first, min(first + PIECE, size) - 1,
                                                       folder / f"{first:012d}"))
                for first in range(0, size, PIECE)]
        try:
            for target, parts in pieces.items():
                for _, future in parts:
                    future.result()
                joined = target.with_name(target.name + ".part") / "joined"
                with open(joined, "wb") as out:
                    for path, _ in parts:
                        out.write(path.read_bytes())
                joined.replace(target)
                shutil.rmtree(target.with_name(target.name + ".part"))
                print(f"  got  {target.name}  {target.stat().st_size / 1e6:.1f} MB", flush=True)
        except BaseException:
            pool.shutdown(wait=False, cancel_futures=True)
            raise


def license_on_page(slug: str) -> str | None:
    """Read the license from the dataset page, so a change is noticed."""
    text = html.unescape(re.sub(r"<[^>]+>", "\n", get(f"{SITE}/content/{slug}/").decode("utf-8", "replace")))
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    for a, b in zip(lines, lines[1:]):
        if a in ("License", "License (for files):"):
            return b
    return None


def download(key: str) -> None:
    item = DATASETS[key]
    print(f"\n{item['title']}  ({SITE}/content/{item['slug']}/)", flush=True)
    found = license_on_page(item["slug"])
    print(f"  license: {found or 'NOT FOUND on the page'}", flush=True)
    if found != item["license"]:
        raise SystemExit(f"  Stopped: expected '{item['license']}'. Check the page before you use this data.")
    folder = DATA / key
    folder.mkdir(parents=True, exist_ok=True)
    targets = {folder / Path(name).name: name for name in item["files"]}
    missing = [t for t in targets if not t.exists()]
    print(f"  {len(targets) - len(missing)} of {len(targets)} files already here", flush=True)
    fetch_all([(f"{SITE}/files/{item['slug']}/{targets[t]}", t) for t in missing])
    for target in targets:
        if hashlib.sha256(target.read_bytes()).hexdigest() != SHA256[f"{key}/{target.name}"]:
            target.unlink()
            raise SystemExit(f"  Stopped: checksum mismatch for {target.name}; the file was removed. Run again.")
    print(f"  {len(targets)} checksums match")
    print(f"  try: {item['try']}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Download public ECG, EMG, EOG and EEG recordings for replay.")
    parser.add_argument("names", nargs="*", metavar="NAME", help=f"{', '.join(DATASETS)} or all")
    names = parser.parse_args().names
    if not names:
        for key, item in DATASETS.items():
            print(f"{key}: {item['title']}, {item['size']}\n  license: {item['license']}\n  {item['note']}\n")
        return 0
    bad = [n for n in names if n != "all" and n not in DATASETS]
    if bad:
        parser.error(f"unknown dataset: {', '.join(bad)}")
    try:
        for key in DATASETS if "all" in names else dict.fromkeys(names):
            download(key)
    except (OSError, http.client.HTTPException) as exc:
        print(f"  Download failed: {exc}. Run the command again to continue.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
