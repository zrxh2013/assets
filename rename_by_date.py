"""按日期批量重命名文件（照片优先读取 EXIF 拍摄时间）

依赖：
    pip install pillow

用法：
    python rename_by_date.py <目录> [选项]

示例：
    # 按拍摄时间重命名：20261108_153000.jpg
    python rename_by_date.py ./photos

    # 只要日期，不带时间：20261108.jpg（重名自动加 _1、_2 序号）
    python rename_by_date.py ./photos --format "%Y%m%d"

    # 预览模式（不实际修改）
    python rename_by_date.py ./photos --dry-run
"""

import argparse
from datetime import datetime
from pathlib import Path

try:
    from PIL import Image
    from PIL.ExifTags import TAGS
    HAS_PIL = True
except ImportError:
    HAS_PIL = False


def get_exif_datetime(path: Path):
    """读取照片 EXIF 拍摄时间，失败返回 None"""
    if not HAS_PIL:
        return None
    try:
        with Image.open(path) as img:
            exif = img.getexif()
            if not exif:
                return None
            # 优先 DateTimeOriginal（36867），其次 DateTime（306）
            for tag_id in (36867, 306):
                value = exif.get(tag_id)
                if value:
                    return datetime.strptime(value, "%Y:%m:%d %H:%M:%S")
            # 部分相机的原始时间存在 EXIF 扩展 IFD 中
            exif_ifd = exif.get_ifd(0x8769)
            value = exif_ifd.get(36867)
            if value:
                return datetime.strptime(value, "%Y:%m:%d %H:%M:%S")
    except Exception:
        return None
    return None


def main():
    parser = argparse.ArgumentParser(description="按文件日期批量重命名（照片优先 EXIF 时间）")
    parser.add_argument("directory", help="目标目录")
    parser.add_argument("--format", default="%Y%m%d_%H%M%S",
                        help="日期格式（strftime），默认 %%Y%%m%%d_%%H%%M%%S")
    parser.add_argument("--recursive", action="store_true", help="递归处理子目录")
    parser.add_argument("--dry-run", action="store_true", help="预览模式，不实际重命名")
    args = parser.parse_args()

    if not HAS_PIL:
        print("提示：未安装 Pillow，将使用文件修改时间。安装：pip install pillow\n")

    directory = Path(args.directory)
    if not directory.is_dir():
        print(f"错误：{directory} 不是有效目录")
        return

    files = directory.rglob("*") if args.recursive else directory.iterdir()
    files = [p for p in files if p.is_file()]

    if not files:
        print("目录中没有文件")
        return

    # 先取每个文件的时间：EXIF 优先，取不到用修改时间
    dated_files = []
    for p in files:
        dt = get_exif_datetime(p)
        source = "EXIF" if dt else "修改时间"
        if dt is None:
            dt = datetime.fromtimestamp(p.stat().st_mtime)
        dated_files.append((p, dt, source))

    # 按时间排序，保证重名时的序号分配稳定
    dated_files.sort(key=lambda item: item[1])

    used_names = set()
    renamed = 0

    for old_path, dt, source in dated_files:
        date_str = dt.strftime(args.format)
        suffix = old_path.suffix.lower()

        new_path = old_path.with_name(date_str + suffix)
        # 重名处理：自动追加 _1、_2 ...
        counter = 1
        while (new_path.exists() and new_path != old_path) or str(new_path) in used_names:
            new_path = old_path.with_name(f"{date_str}_{counter}{suffix}")
            counter += 1

        if new_path == old_path:
            continue

        used_names.add(str(new_path))
        prefix = "[预览]" if args.dry_run else "[完成]"
        print(f"{prefix} {old_path.name} -> {new_path.name}（{source}）")

        if not args.dry_run:
            old_path.rename(new_path)
        renamed += 1

    print(f"\n共重命名 {renamed} 个文件" + ("（预览模式）" if args.dry_run else ""))


if __name__ == "__main__":
    main()
