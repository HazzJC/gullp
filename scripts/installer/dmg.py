# The layout of the Mac installer window, read by dmgbuild. scripts/dmg.mjs passes in `app`.
app = defines["app"]  # noqa: F821
here = defines["here"]  # noqa: F821

format = "ULMO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
background = here + "/dmg.png"  # dmg@2x.png beside it is used on Retina screens.
window_rect = ((240, 180), (600, 448))  # The picture is 420 high, and the title bar takes 28.
default_view = "icon-view"
show_icon_preview = False
icon_size = 96
text_size = 13
icon_locations = {"Gullp.app": (160, 262), "Applications": (440, 262)}
