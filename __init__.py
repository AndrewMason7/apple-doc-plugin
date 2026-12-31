"""
Apple Developer Documentation Plugin for Hermes Agent.

Exposes the `hermes_sdk.Plugin` instance providing offline Apple API documentation
search, SQLite FTS5 matching, Apple DocC extraction, Swift compiler grounding,
`/apple-docs` commands, and `@apple:` context references.
"""

from .bridges.hermes import plugin

__all__ = ["plugin"]
