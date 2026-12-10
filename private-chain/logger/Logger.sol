// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract Logger {
    event Log(address indexed sender, bytes32 indexed ref, string data);

    function log(bytes32 ref, string calldata data) external {
        emit Log(msg.sender, ref, data);
    }
}
