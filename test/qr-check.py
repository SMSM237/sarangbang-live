"""Read published QR matrices through an independent encoder and a PNG decoder."""

import json
import subprocess

import cv2
import numpy as np
import qrcode


def main():
    addresses = [
        'http://localhost:4173/join/HG96HGL3',
        'https://eungdap-preview-technical-review.example.com/join/ASE3HHUR',
        'https://preview-stage-audience-links-with-a-long-but-realistic-hostname.example.net/join/ZR75NXG2',
        'https://www.' + 'a' * 51 + '.eungdap-room-very-long-preview-hostname.example.com/join/Y2YBNKH9',
    ]
    program = "import { qrMatrix } from './site/qr.mjs'; console.log(JSON.stringify(JSON.parse(process.argv[1]).map(qrMatrix)));"
    matrices = json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', program, json.dumps(addresses)], text=True, encoding='utf-8'
    ))
    versions = []
    for address, matrix in zip(addresses, matrices, strict=True):
        version = (len(matrix) - 17) // 4
        versions.append(version)
        matched = False
        for mask in range(8):
            other = qrcode.QRCode(version=version, error_correction=qrcode.constants.ERROR_CORRECT_L,
                                 border=0, mask_pattern=mask)
            other.add_data(qrcode.util.QRData(address, mode=qrcode.util.MODE_8BIT_BYTE))
            other.make(fit=False)
            if matrix == other.get_matrix():
                matched = True
                break
        assert matched, f'version {version} did not match the independent QR encoder'
        padded = np.pad(np.uint8(matrix), 4)
        monochrome = (1 - padded) * 255
        for pixels_per_module in [3, 6, 12]:
            image = cv2.resize(monochrome, None, fx=pixels_per_module, fy=pixels_per_module, interpolation=cv2.INTER_NEAREST)
            content, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
            assert content == address, f'{address} failed at {image.shape[0]}×{image.shape[1]}'
    assert versions == [3, 4, 5, 6], versions
    print('QR versions 3–6 match Python qrcode and decode at 3, 6, and 12 pixels per module.')


if __name__ == '__main__':
    main()
