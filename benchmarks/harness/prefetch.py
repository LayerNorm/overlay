"""Populate Harbor 0.28's local task cache from the pinned dataset manifests."""
import asyncio
import json
from pathlib import Path

from harbor.registry.client.package import PackageDatasetClient
from harbor.tasks.client import TaskClient

from suite import EXCLUDED, HERE


async def main():
    for dataset, names in json.loads((HERE / "tasks.json").read_text()).items():
        wanted = set(names).difference(EXCLUDED)
        metadata = await PackageDatasetClient()._get_dataset_metadata(dataset)
        tasks = [task for task in metadata.task_ids if task.name in wanted]
        if len(tasks) != len(wanted) or {t.name for t in tasks} != wanted:
            raise RuntimeError(f"Task selection changed for {dataset}")
        for task in tasks:
            # The registry sometimes fails to negotiate the dataset-level transfer.
            # Download the exact content-addressed task archive through Harbor.
            if not task.ref.startswith("sha256:"):
                raise RuntimeError(f"Unpinned task {task.name}")
            result = await TaskClient().download_tasks([task])
            path, = result.paths
            if Path(path).name != task.ref.split(":")[1] or not (Path(path) / "task.toml").is_file():
                raise RuntimeError(f"Unexpected archive for {task.name}")
            print(task.name, task.ref, flush=True)


if __name__ == "__main__":
    asyncio.run(main())
