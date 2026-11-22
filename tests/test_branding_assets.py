import unittest
from pathlib import Path

from src import library_server


class BrandingAssetRouteTests(unittest.TestCase):
    def test_logo_route_maps_to_the_single_packaged_logo(self):
        handler = object.__new__(library_server.LibraryHandler)

        actual = Path(
            library_server.LibraryHandler.translate_path(
                handler, "/app-assets/app_logo.png"
            )
        )
        expected = (
            library_server.PROJECT_ROOT / "assets" / "app_logo.png"
        ).resolve(strict=False)

        self.assertEqual(actual, expected)

    def test_other_app_asset_names_are_not_served(self):
        handler = object.__new__(library_server.LibraryHandler)
        handler.path = "/app-assets/app_icon.png"
        handler.headers = {}
        handler.directory = str(library_server.PROJECT_ROOT)

        self.assertFalse(handler._is_allowed_static_path())

    def test_app_asset_path_traversal_is_not_served(self):
        handler = object.__new__(library_server.LibraryHandler)
        handler.path = "/app-assets/../config/settings.json"
        handler.headers = {}
        handler.directory = str(library_server.PROJECT_ROOT)

        self.assertFalse(handler._is_allowed_static_path())


if __name__ == "__main__":
    unittest.main()
