"""Chrome's built-in test camera plays the webcam. Only a double blink may take a photo."""


def test_only_a_double_blink_takes_a_photo(sim, open_demo):
    s = sim("eog")
    page = open_demo("blink-shutter", s)
    page.wait_for_selector("#shoot:enabled")
    page.wait_for_timeout(800)
    for delay in (0, 1.2):  # two blinks, too far apart
        s.event("blink", delay=delay)
    s.event("look_right", delay=2.2, hold=0.5)
    page.wait_for_timeout(4000)
    assert page.locator("figure").count() == 0 and page.inner_text("#count") == ""

    s.event("blink", duration=0.2)
    s.event("blink", duration=0.2, delay=0.4)
    page.wait_for_function("document.getElementById('count').textContent === '3'", timeout=2000)
    page.wait_for_selector("figure img", timeout=6000)
    size = page.evaluate("(async () => { const i = document.querySelector('figure img'); await i.decode(); return [i.naturalWidth, i.naturalHeight]; })()")
    assert size[0] >= 640 and size[1] >= 360
    colours = page.evaluate("""() => { const i = document.querySelector('figure img'), c = document.createElement('canvas');
        c.width = c.height = 16; const g = c.getContext('2d'); g.drawImage(i, 0, 0, 16, 16);
        return new Set(new Uint32Array(g.getImageData(0, 0, 16, 16).data.buffer)).size; }""")
    assert colours > 1  # a picture, not a black frame
    with page.expect_download() as download:
        page.click("figure a")
    assert download.value.suggested_filename == "blink-shutter-1.jpg"


def test_a_missing_camera_is_explained(sim, browser):
    import harness

    context = browser.new_context()
    page = context.new_page()
    page.add_init_script("navigator.mediaDevices.getUserMedia = async () => { throw new Error('Permission denied') }")
    page.goto(harness.page_url("blink-shutter", sim("eog")))
    page.wait_for_selector("#message button")
    assert "Permission denied" in page.inner_text("#message") and not page.is_enabled("#shoot")
    context.close()
