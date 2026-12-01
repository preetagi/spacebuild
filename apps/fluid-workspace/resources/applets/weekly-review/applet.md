# Weekly Review

Review commitments using the same authorized resource collection.

```flow-applet
{
  "format": "flow-applet",
  "schema": 1,
  "id": "flow.personal/weekly-review",
  "version": "1.0.0",
  "name": "Weekly Review",
  "summary": "Review commitments using the same authorized resource collection.",
  "view": "weekly-review",
  "bindings": [
    {
      "alias": "commitments",
      "resource_type": {
        "id": "flow.core/commitment",
        "version": "1.0.0",
        "sha256": "4be8237d3d67becb653a25a4ea4aead8a5e471276c246edaf9b83a458087d0ac"
      },
      "required": true,
      "operations": [
        {
          "id": "flow.core/commitment.list",
          "version": "1.0.0",
          "sha256": "9991d50fe9bdb9a935e092b03ffe19cac5e784ac67ca6d1699d225bd236ff870"
        },
        {
          "id": "flow.core/commitment.get",
          "version": "1.0.0",
          "sha256": "5c4375a3d6de466b96294fb449647bcb562967cab4923e1105ce2a54ca1116eb"
        },
        {
          "id": "flow.core/commitment.create",
          "version": "1.0.0",
          "sha256": "fa74f45bbe7cac258c23f71a59de6a4fc5cf87517e16e881ea0a7aaf733b07ca"
        },
        {
          "id": "flow.core/commitment.complete",
          "version": "1.0.0",
          "sha256": "8f7567022fdd55d5ab74934dd2629f58dd080dbb847dc8416d3d29f26ee96ce8"
        },
        {
          "id": "flow.core/commitment.reschedule",
          "version": "1.0.0",
          "sha256": "55f999709b1c8cf47845851bae05c5de9a65e097a1752be3bc51e5a217b49d42"
        }
      ]
    }
  ],
  "optional_operations": [
    {
      "id": "flow.core/calendar.list",
      "version": "1.0.0",
      "sha256": "7dc16fc1b9ec6721bb370e3c92c4c12ab4e54b5a1cf25f58ad3d91e7d2a9885b"
    }
  ]
}
```
