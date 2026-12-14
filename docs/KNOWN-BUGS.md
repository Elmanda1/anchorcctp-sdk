# Known bugs

No open known bugs.

Known bugs are pinned by expected-failure tests. Each test asserts the
correct behavior and is wrapped in `.failing` / `it.fails`, so the suite stays green while the bug exists.
Fixing a bug makes the wrapped test pass, which turns the suite red: in the same change, convert the
`.failing` / `it.fails` to a normal test and delete the row here.
