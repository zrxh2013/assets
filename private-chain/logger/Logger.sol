// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract Logger {
    event Log(address indexed sender, string data);

    function log(string calldata data) external {
        emit Log(msg.sender, data);
    }
}
